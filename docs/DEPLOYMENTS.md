# Deployments & on-chain evidence

## QDay Aevum Testnet (chain 44005), live since 7 Dec 2026

| Item | Value |
|---|---|
| AgentRouterSettlement | [`0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184`](https://explorer-test.qday.info/address/0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184) · **source verified** (full match, Blockscout standard JSON input) |
| Deploy transaction | [`0xa5b70fc8…ce67`](https://explorer-test.qday.info/tx/0xa5b70fc8f3ac6e3f64dcf4af97c28f2cf48dc0e1728f9b0222cf25fccd48ce67) · block 5105549 · 2026-12-07 10:53:54 UTC |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` (ERC-20, 6 decimals, permit + EIP-3009; verified via RPC) |
| Relayer / admin / operator | [`0xf673E147305324226f6511D064036BA72eBFacdc`](https://explorer-test.qday.info/address/0xf673E147305324226f6511D064036BA72eBFacdc) |
| Demo owner wallet | [`0xB905C409D2FCBaf6323Cd822BC452c8909cf4053`](https://explorer-test.qday.info/address/0xB905C409D2FCBaf6323Cd822BC452c8909cf4053) |
| Evidence session key | `0xfBb049b36a001C18B59BCD1cCC9c911A42870811` |
| Evidence mandate id | `0xdcdcf23d14a7a61485684c623b7f3baf9ba3c0157c518fc5dd726f59fed09d43` |
| Registered payees | Meridian `0x554658230D2d35499EF440888140A2E673044Fb7` · Atlas `0x67aEbd876745c4E4FC5De6F39673B740ee15a4F7` · QuickQuote `0x330c1D505bCdE92200A2b6bc8AdE621c186b2Ee8` |
| Compiler | solc 0.8.28, optimizer 200 runs, EVM paris; escrow window 3600 s |

Machine-readable copy: [`deployments/aevum-testnet.json`](../deployments/aevum-testnet.json).

### Evidence run (`scripts/testnet-evidence.mjs`), broadcast 7 Dec 2026 10:53–10:54 UTC
All 14 transactions behaved exactly as planned. The three reverts are deliberate: each one shows the contract refusing an unsafe payment, and the explorer decodes the custom error.

| # | Step | Scenario | Result | Transaction |
|---|---|---|---|---|
| 1 | Deploy AgentRouterSettlement | setup | success ✅ | [0xa5b70fc8…ce67](https://explorer-test.qday.info/tx/0xa5b70fc8f3ac6e3f64dcf4af97c28f2cf48dc0e1728f9b0222cf25fccd48ce67) |
| 2 | Register payee meridian | A · confirmation of payee | success ✅ | [0x35d051a3…ef88](https://explorer-test.qday.info/tx/0x35d051a3cafbbe81b287af340130eecd04ae38a31421dcb60f19805846e1ef88) |
| 3 | Register payee atlas | A · confirmation of payee | success ✅ | [0xd830d11e…123d](https://explorer-test.qday.info/tx/0xd830d11ebd05f1999daa040fe34975ff3095a8216b632284661c2fa229e5123d) |
| 4 | Register payee quickquote | A · confirmation of payee | success ✅ | [0x8ef6cc34…b7ca](https://explorer-test.qday.info/tx/0x8ef6cc34363d0bda0e4df5790abd07e408a2230f1b6f828853447e3b4fd0b7ca) |
| 5 | Owner approves 2.00 tUSD8 to settlement | B · authorization | success ✅ | [0x03c4b939…9834](https://explorer-test.qday.info/tx/0x03c4b939cae841d233376a7e6638af0031170be126d26a1e5c6f362fd4869834) |
| 6 | Owner creates mandate (2.00 total, 0.50/tx, 2.00/day, 30 days) | B · authorization | success ✅ | [0x687f58fa…165b](https://explorer-test.qday.info/tx/0x687f58fad659136d5fd1a0a7432ba13eaea84778bd7dc15c09047e5fe2e4165b) |
| 7 | Purchase A: lock 0.30 tUSD8 in escrow (Meridian) | B · autonomous purchase | success ✅ | [0x19639a5d…651b](https://explorer-test.qday.info/tx/0x19639a5d33b9428e881757acf65e8e0735cc76cc0372617febe5ac984af4651b) |
| 8 | Purchase A: release escrow to Meridian after validation | B · settlement | success ✅ | [0xb247d484…c500](https://explorer-test.qday.info/tx/0xb247d4844557827da0fef9d51d36689da41bd970908befde532600572306c500) |
| 9 | Purchase B: lock 0.30 tUSD8 in escrow (Meridian) | C · recovery | success ✅ | [0x39cd10f7…9480](https://explorer-test.qday.info/tx/0x39cd10f7b18a5db580df156fd4b6b7312ac7c55514f6712459d5b2fae5df9480) |
| 10 | Purchase B: invalid output → refund escrow to owner | C · refund | success ✅ | [0xeb0ef6f3…69bd](https://explorer-test.qday.info/tx/0xeb0ef6f3cf88af8d72c43303d9139e29f626296444facce54d9fbc9bfee169bd) |
| 11 | Over-limit attempt: 0.60 > 0.50 per-tx cap | D · spending cap | reverted `PerTxLimitExceeded` ✅ | [0x66aa4c58…69bc](https://explorer-test.qday.info/tx/0x66aa4c58435d85c37c941b6ec0dde2100627b5ad638543cbe43883b339d469bc) |
| 12 | Duplicate settlement attempt: re-lock purchase A id | D · duplicate protection | reverted `DuplicatePurchase` ✅ | [0xa6d7a0ed…9296](https://explorer-test.qday.info/tx/0xa6d7a0ed83804a4e468214c28c5d0bd53122a458154a4bac7b2a892cde609296) |
| 13 | Owner revokes the mandate | D · revocation | success ✅ | [0xd57d2a74…4482](https://explorer-test.qday.info/tx/0xd57d2a74c5bcc258066e1d35721b47b9572b9f9462d25b611bf2d5b6dbf54482) |
| 14 | Lock after revocation (valid signature, valid amount) | D · revocation enforced on-chain | reverted `MandateIsRevoked` ✅ | [0xb89d0af3…c5cc](https://explorer-test.qday.info/tx/0xb89d0af39bf11126e7b98e80746ed0e1cda2875bfd17f9113e0730dc49b0c5cc) |

### Final on-chain state (read back after the run)
- **Mandate** `0xdcdcf23d…9d43`: revoked; total cap 2.00, per-tx cap 0.50, daily cap 2.00; spent 0.30 (purchase B's refund was credited back to the budget).
- **Escrow A**: Released, 0.30 tUSD8 to Meridian. **Escrow B**: Refunded, 0.30 tUSD8 back to the owner.
- **Balances**: owner 1.70 tUSD8 (started with 2.00), Meridian 0.30 tUSD8, settlement contract 0.00 (nothing stuck in escrow).
- **Gas**: about 0.008 tQDAY for the whole run.

### How it was run
The transactions were signed offline (`node scripts/testnet-evidence.mjs plan`), rehearsed on a chain-44005 replica, then broadcast in order through the public RPC, waiting for each receipt. The source was verified with `contracts/verification/AgentRouterSettlement.standard-input.json`, which reproduces the deployed bytecode byte for byte.

**Getting test tokens** (for re-running): web faucet https://faucet.qday.info (tQDAY and tUSD8), or in the QDay Discord (https://discord.gg/bYPhjmrSfK) react ✅ in `#verify`, then run `/faucet <address>` in `#faucet` (1 tQDAY + 5 tUSD8, once per Discord account and address). Wallet apps only show tUSD8 after it is imported as a custom token (`0x4565…3483`, 6 decimals).

Purchases made by the running QCart server against this deployment (`SETTLEMENT_ADDRESS=0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184`) appear on the contract's explorer page under the same `lockPayment` / `releasePayment` / `refundPayment` methods.
