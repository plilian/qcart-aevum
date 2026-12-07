# Smart contracts

`contracts/src/AgentRouterSettlement.sol`, Solidity 0.8.28, optimizer 200 runs, EVM `paris` (conservative opcode set), OpenZeppelin Contracts 5 (SafeERC20, EIP712, ECDSA, Ownable2Step, Pausable, ReentrancyGuard). MIT.

The contract keeps the project's working title, `AgentRouterSettlement`. The name is part of the deployed, source-verified bytecode and of its EIP-712 signing domain (`AgentRouterSettlement`, version `1`), so the product was renamed to QCart without redeploying it.

It is a **project-deployed, EVM-compatible fallback** for scoped session keys, spending limits and escrowed settlement. It is **not** an official QDay native module (none was publicly available at build time).

## Model

```
Owner wallet ──createMandate(sessionKey, totalLimit, perTxLimit, dailyLimit, expiresAt, restrictRecipients, recipients[])──► Mandate
                                   (tUSD8 stays in the owner's wallet; ERC-20 allowance or EIP-2612 permit)

Session key ──signs EIP-712 PurchaseAuthorization{mandateId, purchaseId, recipient, amount, quoteHash, deadline}
Relayer (operator) ──lockPayment(auth, sig)──► checks ► transferFrom(owner → contract) ► Escrow{Locked}
                        ├─ releasePayment(purchaseId)   (operator or payer)      ► recipient
                        ├─ refundPayment(purchaseId, r) (operator or recipient)  ► payer, budget credited back
                        └─ reclaimExpired(purchaseId)   (payer, after window)    ► payer
```

## Functions

| Function | Who | Effect |
|---|---|---|
| `createMandate(p, recipients)` | owner | Creates a mandate for one session key. `mandateId = keccak256(chainid, contract, owner, sessionKey, nonce)` |
| `createMandateWithPermit(p, recipients, value, deadline, v, r, s)` | owner | Applies an EIP-2612 permit (tUSD8 supports it), then creates the mandate in one tx. A failed permit is ignored (front-running safe) |
| `updateMandateLimits(id, total, perTx, daily, expiresAt)` | mandate owner | Change limits; total can't go below already spent |
| `setMandateRecipient(id, recipient, allowed)` | mandate owner | Per-mandate recipient allowlist (used when `restrictRecipients`) |
| `revokeMandate(id)` | mandate owner | Permanent; existing escrows still resolve |
| `lockPayment(auth, signature)` | operator | Validates and pulls funds into escrow |
| `releasePayment(purchaseId)` | operator or payer | Escrow → bound recipient (recipient must still be registered) |
| `refundPayment(purchaseId, reason)` | operator or recipient | Escrow → payer; credits the mandate's spent and daily counters |
| `reclaimExpired(purchaseId)` | payer | After `escrowWindow` (deployed: 3600 s) |
| `setOperator`, `setRecipient`, `pause`, `unpause` | admin (Ownable2Step) | Operators, payee registry (confirmation of payee), emergency stop for **new** locks/mandates only |
| `getMandate`, `getEscrow`, `remaining`, `hashPurchaseAuthorization`, `domainSeparator` | view | |

## `lockPayment` checks (in order)
Mandate exists · not revoked · not expired · authorization deadline · **purchase id never used** · amount > 0 · amount ≤ per-tx cap · recipient registered (and allowlisted if restricted) · daily window rollover · spent + amount ≤ total · today + amount ≤ daily · **EIP-712 signer == mandate session key** → effects → `safeTransferFrom(owner, this, amount)` → `PaymentLocked`.

## Invariants
1. Escrowed funds can only be transferred to the escrow's bound recipient or its payer.
2. A purchase id can be locked at most once, ever, so duplicate settlement is impossible.
3. For every mandate: `spent ≤ totalLimit`; per-day locked amount ≤ `dailyLimit`; every lock ≤ `perTxLimit`.
4. No lock is possible after revocation or expiry, or while paused.
5. Neither the operator alone nor the session key alone can move funds.

## Events
`MandateCreated`, `MandateUpdated`, `MandateRecipientSet`, `MandateRevoked`, `PaymentLocked`, `PaymentReleased`, `PaymentRefunded`, `OperatorSet`, `RecipientRegistered`. These are indexable audit events.

## Errors
`ZeroAddress`, `InvalidLimits`, `InvalidExpiry`, `MandateNotFound`, `NotMandateOwner`, `MandateIsRevoked`, `MandateExpired`, `AuthorizationExpired`, `InvalidSignature`, `NotOperator`, `DuplicatePurchase`, `ZeroAmount`, `PerTxLimitExceeded`, `TotalLimitExceeded`, `DailyLimitExceeded`, `RecipientNotAllowed`, `EscrowNotLocked`, `NotAuthorized`, `EscrowWindowOpen`. The server decodes them (`revertReason`) and treats limit, revocation, signature and duplicate errors as permanent: it never retries those.

## Tests (`forge test`) — 30 passing
Mandate creation and validation; lock and release; payer release; stranger release blocked; refund with budget credit; recipient-initiated refund; release-after-refund blocked; reclaim window; duplicate purchase id (including after refund); wrong-key signature; tampered amount or recipient; operator-only lock; authorization deadline; per-tx, daily (with day rollover) and total limits; insufficient allowance; expired mandate; revocation (escrows locked earlier still resolve); limit updates (not below spent); unregistered recipient; restricted allowlist; release blocked after deregistration; admin-only controls; pause semantics; permit path.

The tests use a minimal in-repo cheatcode harness (`test/utils/Harness.sol`) instead of a forge-std mirror, so there are no extra dependencies.

## Build, deploy, verify
```bash
cd contracts && npm install && forge build && forge test
cd .. && npm run deploy:testnet     # RELAYER_PRIVATE_KEY funded with tQDAY
npm run verify:testnet              # Blockscout v2 standard-JSON verification
```
`contracts/verification/AgentRouterSettlement.standard-input.json` reproduces the deployed bytecode exactly (checked byte for byte).
