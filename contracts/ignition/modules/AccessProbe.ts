import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

export default buildModule('AccessProbeModule', (m) => ({ probe: m.contract('AccessProbe') }));
