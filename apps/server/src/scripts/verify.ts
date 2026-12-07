/**
 * Verify AgentRouterSettlement source on the QDay explorer (Blockscout v2 API, standard JSON input).
 *   npm run verify -w apps/server            (reads deployments/aevum-testnet.json)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters } from 'viem';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

async function main() {
  const dep = JSON.parse(fs.readFileSync(path.join(root, 'deployments/aevum-testnet.json'), 'utf8'));
  const explorer = process.env.EXPLORER_URL ?? 'https://explorer-test.qday.info';
  const input = fs.readFileSync(path.join(root, 'contracts/verification/AgentRouterSettlement.standard-input.json'));
  const ctor = encodeAbiParameters(
    [{ type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'uint64' }],
    [dep.token, dep.admin, dep.operator, BigInt(dep.escrowWindowSeconds)],
  ).slice(2);
  const form = new FormData();
  form.set('compiler_version', 'v0.8.28+commit.7893614a');
  form.set('contract_name', 'AgentRouterSettlement');
  form.set('license_type', 'mit');
  form.set('autodetect_constructor_args', 'false');
  form.set('constructor_args', ctor);
  form.set('files[0]', new Blob([input], { type: 'application/json' }), 'AgentRouterSettlement.standard-input.json');
  const res = await fetch(`${explorer}/api/v2/smart-contracts/${dep.address}/verification/via/standard-input`, { method: 'POST', body: form });
  console.log(res.status, await res.text());
  console.log(`Check: ${explorer}/address/${dep.address}?tab=contract`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
