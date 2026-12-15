import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

export default buildModule('HunchModule', (m) => ({ hunch: m.contract('Hunch') }));
