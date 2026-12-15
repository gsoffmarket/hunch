// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8, ebool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// Hunch is a hidden-target party game. Each round the contract draws a target
/// on a 0..63 dial that only the Psychic can decrypt. The Psychic publishes a
/// clue, every other player seals an encrypted guess, optionally reads one
/// private nudge (left, right or exact) and seals a second guess. Once every
/// decision is irrevocable the round's handles are made publicly decryptable,
/// and anyone relays the cleartexts and KMS proof to `settle`.
///
/// Design notes:
/// - Points are computed in plaintext at settlement from the verified
///   cleartexts. Nothing reads points before the reveal, so encrypting them
///   would add FHE cost without hiding anything, and keeping the scoring rule
///   in plain Solidity lets anyone recompute it from the transcript.
/// - With the second look on, the nudge is computed inside the first seal, so
///   a guesser's transactions are always "seal, seal" and asking for the nudge
///   is a private signed read, not a public transaction.
/// - A room with one human and at least one ghost is solo play: there is no
///   Psychic, and the round opens straight into guessing.
/// - The settlement handle list is rebuilt from storage, never taken from the
///   caller, and the phase machine freezes it once the reveal opens.
contract Hunch is ZamaEthereumConfig {
    uint8 public constant ROUNDS = 5;
    uint8 public constant DIAL_SIZE = 64;
    uint8 public constant DECK_SIZE = 24;
    uint8 public constant MAX_SEATS = 8;
    uint8 public constant MAX_GHOSTS = 2;
    uint8 public constant CLUE_BYTES_MAX = 40;
    uint64 public constant PHASE_WINDOW = 10 minutes;

    uint8 public constant NUDGE_LEFT = 1;
    uint8 public constant NUDGE_RIGHT = 2;
    uint8 public constant NUDGE_EXACT = 3;

    /// NO_SEAT marks a round without a Psychic (solo play).
    uint8 public constant NO_SEAT = type(uint8).max;
    /// UNSEALED marks a guess that was never sealed in a settled round.
    uint8 public constant UNSEALED = type(uint8).max;

    enum Phase {
        None,
        Lobby,
        Clue,
        Guessing,
        Revealing,
        Scored,
        Finished,
        Abandoned
    }

    struct Room {
        address host;
        uint8 maxSeats;
        uint8 ghostCount;
        bool hasSecondLook;
        Phase phase;
        uint8 round;
        uint8 psychicSeat;
        uint8 cardA;
        uint8 cardB;
        uint8 cardChosen;
        uint64 deadline;
        string clue;
        address[] players;
        uint16[] totals;
        uint16[] ghostTotals;
        euint8 target;
        euint8[] ghostGuesses;
    }

    /// RoomView is the public projection of a Room.
    struct RoomView {
        address host;
        uint8 maxSeats;
        uint8 ghostCount;
        bool hasSecondLook;
        Phase phase;
        uint8 round;
        uint8 psychicSeat;
        uint8 cardA;
        uint8 cardB;
        uint8 cardChosen;
        uint64 deadline;
        string clue;
        address[] players;
        uint16[] totals;
        uint16[] ghostTotals;
    }

    /// Seal is one guesser's encrypted state in the current round.
    /// stage: 0 nothing sealed, 1 first guess sealed, 2 second guess sealed.
    struct Seal {
        uint8 stage;
        euint8 first;
        euint8 second;
        euint8 nudge;
    }

    /// Result is a settled round in plaintext, kept for receipts and checkers.
    struct Result {
        uint8 psychicSeat;
        uint8 card;
        uint8 target;
        uint8 psychicPoints;
        string clue;
        uint8[] firstGuesses;
        uint8[] finalGuesses;
        uint8[] points;
        uint8[] ghostGuesses;
        uint8[] ghostPoints;
    }

    uint256 public roomCount;
    uint256 public abandonedCount;
    uint256 public settledRoundCount;

    mapping(uint256 roomId => Room) private _rooms;
    mapping(uint256 roomId => mapping(address player => uint8 seatPlusOne)) private _seatOf;
    mapping(uint256 roomId => mapping(uint8 round => mapping(uint8 seat => Seal))) private _seals;
    mapping(uint256 roomId => mapping(uint8 round => Result)) private _results;
    mapping(bytes32 inputHandle => bool) private _isInputUsed;

    event RoomCreated(uint256 indexed roomId, address indexed host, uint8 maxSeats, uint8 ghostCount, bool hasSecondLook);
    event PlayerJoined(uint256 indexed roomId, address indexed player, uint8 seat);
    event RoundStarted(
        uint256 indexed roomId,
        uint8 indexed round,
        uint8 psychicSeat,
        uint8 cardA,
        uint8 cardB,
        bytes32 targetHandle,
        bytes32[] ghostHandles
    );
    event ClueSet(uint256 indexed roomId, uint8 indexed round, uint8 card, string clue);
    event GuessSealed(uint256 indexed roomId, uint8 indexed round, uint8 indexed seat, uint8 stage, bytes32 handle);
    event RevealRequested(uint256 indexed roomId, uint8 indexed round, bytes32[] handles);
    event RoundSettled(uint256 indexed roomId, uint8 indexed round, uint8 target, uint8 psychicPoints);
    event RoomAbandoned(uint256 indexed roomId, Phase phase);

    error InvalidSetup();
    error WrongPhase(Phase phase);
    error NotHost();
    error NotPlayer();
    error AlreadyJoined();
    error RoomFull();
    error NotEnoughPlayers();
    error NotPsychic();
    error PsychicCannotGuess();
    error InvalidCard();
    error InvalidClue();
    error AlreadySealed();
    error FirstGuessMissing();
    error InputReused();
    error DeadlinePassed();
    error DeadlineNotPassed();
    error RoundIncomplete();
    error InvalidCleartexts();

    // Lobby

    function createRoom(uint8 maxSeats, uint8 ghostCount, bool hasSecondLook) external returns (uint256 roomId) {
        if (maxSeats == 0 || maxSeats > MAX_SEATS || ghostCount > MAX_GHOSTS) revert InvalidSetup();
        if (maxSeats == 1 && ghostCount == 0) revert InvalidSetup();
        roomId = ++roomCount;
        Room storage room = _rooms[roomId];
        room.host = msg.sender;
        room.maxSeats = maxSeats;
        room.ghostCount = ghostCount;
        room.hasSecondLook = hasSecondLook;
        room.phase = Phase.Lobby;
        room.deadline = _deadline();
        emit RoomCreated(roomId, msg.sender, maxSeats, ghostCount, hasSecondLook);
        _join(roomId, room, msg.sender);
    }

    function joinRoom(uint256 roomId) external {
        Room storage room = _rooms[roomId];
        _requirePhase(room, Phase.Lobby);
        if (room.players.length == room.maxSeats) revert RoomFull();
        _join(roomId, room, msg.sender);
    }

    // Round flow

    /// startRound opens the next round. The host starts the first; any player
    /// starts later ones, so a departed host cannot stall the room.
    function startRound(uint256 roomId) external {
        Room storage room = _rooms[roomId];
        _seat(roomId, msg.sender);
        if (room.phase == Phase.Lobby) {
            if (msg.sender != room.host) revert NotHost();
            uint256 humans = room.players.length;
            if (humans < 2 && !(humans == 1 && room.ghostCount > 0)) revert NotEnoughPlayers();
            room.totals = new uint16[](humans);
            room.ghostTotals = new uint16[](room.ghostCount);
        } else if (room.phase != Phase.Scored) {
            revert WrongPhase(room.phase);
        }
        uint8 round = ++room.round;
        uint8 humanCount = uint8(room.players.length);
        room.psychicSeat = humanCount == 1 ? NO_SEAT : (round - 1) % humanCount;
        room.clue = "";
        _offerCards(roomId, room, round);

        euint8 target = FHE.randEuint8(DIAL_SIZE);
        FHE.allowThis(target);
        if (room.psychicSeat != NO_SEAT) FHE.allow(target, room.players[room.psychicSeat]);
        room.target = target;

        bytes32[] memory ghostHandles = new bytes32[](room.ghostCount);
        delete room.ghostGuesses;
        for (uint8 g = 0; g < room.ghostCount; g++) {
            euint8 ghostGuess = FHE.randEuint8(DIAL_SIZE);
            FHE.allowThis(ghostGuess);
            room.ghostGuesses.push(ghostGuess);
            ghostHandles[g] = FHE.toBytes32(ghostGuess);
        }

        room.phase = room.psychicSeat == NO_SEAT ? Phase.Guessing : Phase.Clue;
        room.deadline = _deadline();
        emit RoundStarted(roomId, round, room.psychicSeat, room.cardA, room.cardB, FHE.toBytes32(target), ghostHandles);
    }

    function setClue(uint256 roomId, uint8 card, string calldata clue) external {
        Room storage room = _rooms[roomId];
        _requirePhase(room, Phase.Clue);
        _requireBeforeDeadline(room);
        if (_seat(roomId, msg.sender) != room.psychicSeat) revert NotPsychic();
        if (card != room.cardA && card != room.cardB) revert InvalidCard();
        uint256 length = bytes(clue).length;
        if (length == 0 || length > CLUE_BYTES_MAX) revert InvalidClue();

        room.cardChosen = card;
        room.clue = clue;
        room.phase = Phase.Guessing;
        room.deadline = _deadline();
        emit ClueSet(roomId, room.round, card, clue);
    }

    /// lockGuess seals the first guess. With the second look on it also
    /// computes the private nudge, readable only by this guesser.
    function lockGuess(uint256 roomId, externalEuint8 encryptedGuess, bytes calldata inputProof) external {
        (Room storage room, uint8 seat, Seal storage seal) = _guesser(roomId);
        if (seal.stage != 0) revert AlreadySealed();

        euint8 guess = _readGuess(encryptedGuess, inputProof);
        seal.first = guess;
        seal.stage = 1;
        if (room.hasSecondLook) {
            euint8 nudge = _nudge(guess, room.target);
            FHE.allowThis(nudge);
            FHE.allow(nudge, msg.sender);
            seal.nudge = nudge;
        }
        emit GuessSealed(roomId, room.round, seat, 1, FHE.toBytes32(guess));
        _openRevealIfComplete(roomId, room);
    }

    /// lockSecondGuess seals the guess that scores. It is required whenever the
    /// second look is on, including after an "exact" nudge, so the transaction
    /// pattern never reveals what the nudge said.
    function lockSecondGuess(uint256 roomId, externalEuint8 encryptedGuess, bytes calldata inputProof) external {
        (Room storage room, uint8 seat, Seal storage seal) = _guesser(roomId);
        if (!room.hasSecondLook) revert InvalidSetup();
        if (seal.stage == 0) revert FirstGuessMissing();
        if (seal.stage == 2) revert AlreadySealed();

        euint8 guess = _readGuess(encryptedGuess, inputProof);
        seal.second = guess;
        seal.stage = 2;
        emit GuessSealed(roomId, room.round, seat, 2, FHE.toBytes32(guess));
        _openRevealIfComplete(roomId, room);
    }

    /// openReveal lets anyone open a round whose guessing deadline has passed.
    /// Guessers who never sealed score zero.
    function openReveal(uint256 roomId) external {
        Room storage room = _rooms[roomId];
        _requirePhase(room, Phase.Guessing);
        if (block.timestamp <= room.deadline) revert DeadlineNotPassed();
        _openReveal(roomId, room);
    }

    /// settle verifies the KMS proof over the room's own ordered handle list,
    /// scores the round and stores the plaintext result. Anyone may call it,
    /// and it stays retryable until a valid proof lands.
    function settle(uint256 roomId, bytes calldata cleartexts, bytes calldata decryptionProof) external {
        Room storage room = _rooms[roomId];
        _requirePhase(room, Phase.Revealing);
        bytes32[] memory handles = revealHandles(roomId);
        if (cleartexts.length != handles.length * 32) revert InvalidCleartexts();
        FHE.checkSignatures(handles, cleartexts, decryptionProof);

        Result storage result = _results[roomId][room.round];
        result.psychicSeat = room.psychicSeat;
        result.card = room.cardChosen;
        result.clue = room.clue;
        uint256 cursor = 0;
        uint8 target = _word(cleartexts, cursor++);
        result.target = target;

        uint256 pointsSum = 0;
        uint256 guesserCount = 0;
        for (uint8 seat = 0; seat < room.players.length; seat++) {
            if (seat == room.psychicSeat) {
                result.firstGuesses.push(UNSEALED);
                result.finalGuesses.push(UNSEALED);
                result.points.push(0);
                continue;
            }
            guesserCount++;
            Seal storage seal = _seals[roomId][room.round][seat];
            uint8 first = seal.stage >= 1 ? _word(cleartexts, cursor++) : UNSEALED;
            uint8 finalGuess = seal.stage == 2 ? _word(cleartexts, cursor++) : first;
            uint8 points = finalGuess == UNSEALED ? 0 : score(finalGuess, target);
            result.firstGuesses.push(first);
            result.finalGuesses.push(finalGuess);
            result.points.push(points);
            room.totals[seat] += points;
            pointsSum += points;
        }
        for (uint8 g = 0; g < room.ghostCount; g++) {
            uint8 ghostGuess = _word(cleartexts, cursor++);
            uint8 points = score(ghostGuess, target);
            result.ghostGuesses.push(ghostGuess);
            result.ghostPoints.push(points);
            room.ghostTotals[g] += points;
        }
        if (room.psychicSeat != NO_SEAT) {
            // Round half up, so a Psychic whose guessers average 2.5 earns 3.
            uint8 psychicPoints = uint8((pointsSum * 2 + guesserCount) / (guesserCount * 2));
            result.psychicPoints = psychicPoints;
            room.totals[room.psychicSeat] += psychicPoints;
        }

        settledRoundCount++;
        room.phase = room.round == ROUNDS ? Phase.Finished : Phase.Scored;
        room.deadline = _deadline();
        emit RoundSettled(roomId, room.round, target, result.psychicPoints);
    }

    /// expire abandons a room that stalled before any secret was disclosed:
    /// a lobby nobody started, a Psychic who never gave a clue, or a room
    /// nobody continued after scoring. Remaining secrets stay sealed.
    function expire(uint256 roomId) external {
        Room storage room = _rooms[roomId];
        Phase phase = room.phase;
        if (phase != Phase.Lobby && phase != Phase.Clue && phase != Phase.Scored) revert WrongPhase(phase);
        if (block.timestamp <= room.deadline) revert DeadlineNotPassed();
        room.phase = Phase.Abandoned;
        abandonedCount++;
        emit RoomAbandoned(roomId, phase);
    }

    // Reads

    /// score maps a guess's distance from the target to points: within 2
    /// notches earns 4, within 5 earns 3, within 8 earns 2, anything else 0.
    function score(uint8 guess, uint8 target) public pure returns (uint8) {
        uint8 distance = guess >= target ? guess - target : target - guess;
        if (distance <= 2) return 4;
        if (distance <= 5) return 3;
        if (distance <= 8) return 2;
        return 0;
    }

    /// revealHandles is the fixed disclosure order for the current round:
    /// the target, then each guesser in seat order (first guess, then second
    /// guess if sealed), then each ghost. Unsealed guesses are skipped.
    function revealHandles(uint256 roomId) public view returns (bytes32[] memory handles) {
        Room storage room = _rooms[roomId];
        handles = new bytes32[](1 + room.players.length * 2 + room.ghostCount);
        uint256 count = 0;
        handles[count++] = FHE.toBytes32(room.target);
        for (uint8 seat = 0; seat < room.players.length; seat++) {
            if (seat == room.psychicSeat) continue;
            Seal storage seal = _seals[roomId][room.round][seat];
            if (seal.stage >= 1) handles[count++] = FHE.toBytes32(seal.first);
            if (seal.stage == 2) handles[count++] = FHE.toBytes32(seal.second);
        }
        for (uint8 g = 0; g < room.ghostCount; g++) {
            handles[count++] = FHE.toBytes32(room.ghostGuesses[g]);
        }
        assembly {
            mstore(handles, count)
        }
    }

    /// roomView returns a room's public state. The target and ghost guesses
    /// are omitted; see targetHandle and revealHandles for their handles.
    function roomView(uint256 roomId) external view returns (RoomView memory) {
        Room storage room = _rooms[roomId];
        return RoomView({
            host: room.host,
            maxSeats: room.maxSeats,
            ghostCount: room.ghostCount,
            hasSecondLook: room.hasSecondLook,
            phase: room.phase,
            round: room.round,
            psychicSeat: room.psychicSeat,
            cardA: room.cardA,
            cardB: room.cardB,
            cardChosen: room.cardChosen,
            deadline: room.deadline,
            clue: room.clue,
            players: room.players,
            totals: room.totals,
            ghostTotals: room.ghostTotals
        });
    }

    function targetHandle(uint256 roomId) external view returns (bytes32) {
        return FHE.toBytes32(_rooms[roomId].target);
    }

    /// sealOf returns one seat's stage and handles in a round. Handles are
    /// ciphertext references; reading them reveals nothing.
    function sealOf(uint256 roomId, uint8 round, uint8 seat)
        external
        view
        returns (uint8 stage, bytes32 first, bytes32 second, bytes32 nudge)
    {
        Seal storage seal = _seals[roomId][round][seat];
        return (seal.stage, FHE.toBytes32(seal.first), FHE.toBytes32(seal.second), FHE.toBytes32(seal.nudge));
    }

    function roundResult(uint256 roomId, uint8 round) external view returns (Result memory) {
        return _results[roomId][round];
    }

    function seatOf(uint256 roomId, address player) external view returns (bool isSeated, uint8 seat) {
        uint8 seatPlusOne = _seatOf[roomId][player];
        return (seatPlusOne != 0, seatPlusOne == 0 ? 0 : seatPlusOne - 1);
    }

    // Internals

    function _join(uint256 roomId, Room storage room, address player) private {
        if (_seatOf[roomId][player] != 0) revert AlreadyJoined();
        room.players.push(player);
        uint8 seat = uint8(room.players.length - 1);
        _seatOf[roomId][player] = seat + 1;
        emit PlayerJoined(roomId, player, seat);
    }

    function _guesser(uint256 roomId) private view returns (Room storage room, uint8 seat, Seal storage seal) {
        room = _rooms[roomId];
        _requirePhase(room, Phase.Guessing);
        _requireBeforeDeadline(room);
        seat = _seat(roomId, msg.sender);
        if (seat == room.psychicSeat) revert PsychicCannotGuess();
        seal = _seals[roomId][room.round][seat];
    }

    /// _readGuess validates the encrypted input and clamps it onto the dial.
    /// A guess above 63 is treated as 63; the client never sends one.
    function _readGuess(externalEuint8 encryptedGuess, bytes calldata inputProof) private returns (euint8 guess) {
        bytes32 inputHandle = externalEuint8.unwrap(encryptedGuess);
        if (_isInputUsed[inputHandle]) revert InputReused();
        _isInputUsed[inputHandle] = true;
        guess = FHE.min(FHE.fromExternal(encryptedGuess, inputProof), DIAL_SIZE - 1);
        FHE.allowThis(guess);
        FHE.allow(guess, msg.sender);
    }

    function _nudge(euint8 guess, euint8 target) private returns (euint8) {
        ebool isLow = FHE.lt(guess, target);
        ebool isHigh = FHE.gt(guess, target);
        euint8 leftOrExact = FHE.select(isHigh, FHE.asEuint8(NUDGE_LEFT), FHE.asEuint8(NUDGE_EXACT));
        return FHE.select(isLow, FHE.asEuint8(NUDGE_RIGHT), leftOrExact);
    }

    function _openRevealIfComplete(uint256 roomId, Room storage room) private {
        uint8 doneStage = room.hasSecondLook ? 2 : 1;
        for (uint8 seat = 0; seat < room.players.length; seat++) {
            if (seat == room.psychicSeat) continue;
            if (_seals[roomId][room.round][seat].stage < doneStage) return;
        }
        _openReveal(roomId, room);
    }

    function _openReveal(uint256 roomId, Room storage room) private {
        room.phase = Phase.Revealing;
        bytes32[] memory handles = revealHandles(roomId);
        for (uint256 i = 0; i < handles.length; i++) {
            FHE.makePubliclyDecryptable(euint8.wrap(handles[i]));
        }
        emit RevealRequested(roomId, room.round, handles);
    }

    /// _offerCards picks two distinct prompt cards. The cards are public by
    /// design, so block.prevrandao is enough here; only the target needs FHE.
    function _offerCards(uint256 roomId, Room storage room, uint8 round) private {
        uint256 seed = uint256(keccak256(abi.encode(block.prevrandao, roomId, round)));
        uint8 cardA = uint8(seed % DECK_SIZE);
        room.cardA = cardA;
        room.cardB = uint8((cardA + 1 + (seed >> 8) % (DECK_SIZE - 1)) % DECK_SIZE);
        room.cardChosen = cardA;
    }

    function _word(bytes calldata cleartexts, uint256 index) private pure returns (uint8) {
        uint256 value = uint256(bytes32(cleartexts[index * 32:index * 32 + 32]));
        if (value >= DIAL_SIZE) revert InvalidCleartexts();
        return uint8(value);
    }

    function _seat(uint256 roomId, address player) private view returns (uint8) {
        uint8 seatPlusOne = _seatOf[roomId][player];
        if (seatPlusOne == 0) revert NotPlayer();
        return seatPlusOne - 1;
    }

    function _requirePhase(Room storage room, Phase phase) private view {
        if (room.phase != phase) revert WrongPhase(room.phase);
    }

    function _requireBeforeDeadline(Room storage room) private view {
        if (block.timestamp > room.deadline) revert DeadlinePassed();
    }

    function _deadline() private view returns (uint64) {
        return uint64(block.timestamp) + PHASE_WINDOW;
    }
}
