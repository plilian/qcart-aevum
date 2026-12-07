// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Harness} from "./utils/Harness.sol";
import {AgentRouterSettlement} from "../src/AgentRouterSettlement.sol";
import {MockTUSD8} from "../src/mocks/MockTUSD8.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract AgentRouterSettlementTest is Harness {
    AgentRouterSettlement internal settlement;
    MockTUSD8 internal token;

    address internal admin = address(0xA11CE);
    address internal operator = address(0x0FE7);
    address internal provider = address(0xBEEF);
    address internal provider2 = address(0xCAFE);
    address internal stranger = address(0xBAD);

    uint256 internal ownerPk = 0xA0A0;
    uint256 internal sessionPk = 0x5E55;
    uint256 internal attackerPk = 0xDEAD;
    address internal owner;
    address internal sessionKey;

    uint256 internal constant ONE = 1e6; // 1 tUSD8 (6 decimals)
    uint64 internal constant WINDOW = 1 hours;
    uint256 internal constant START = 1_800_000_000;

    function setUp() public {
        vm.warp(START);
        owner = vm.addr(ownerPk);
        sessionKey = vm.addr(sessionPk);
        token = new MockTUSD8();
        settlement = new AgentRouterSettlement(IERC20(address(token)), admin, operator, WINDOW);
        vm.prank(admin);
        settlement.setRecipient(provider, true);
        vm.prank(admin);
        settlement.setRecipient(provider2, true);
        token.mint(owner, 100 * ONE);
        vm.prank(owner);
        token.approve(address(settlement), type(uint256).max);
    }

    // ------------------------------------------------------------------ helpers

    function _params(uint128 total, uint128 perTx, uint128 daily, bool restrict)
        internal
        view
        returns (AgentRouterSettlement.MandateParams memory)
    {
        return AgentRouterSettlement.MandateParams({
            sessionKey: sessionKey,
            totalLimit: total,
            perTxLimit: perTx,
            dailyLimit: daily,
            expiresAt: uint64(block.timestamp + 7 days),
            restrictRecipients: restrict
        });
    }

    function _mandate() internal returns (bytes32 id) {
        address[] memory none = new address[](0);
        vm.prank(owner);
        id = settlement.createMandate(_params(uint128(5 * ONE), uint128(ONE), uint128(2 * ONE), false), none);
    }

    function _auth(bytes32 mandateId, bytes32 purchaseId, address to, uint256 amount)
        internal
        view
        returns (AgentRouterSettlement.PurchaseAuthorization memory)
    {
        return AgentRouterSettlement.PurchaseAuthorization({
            mandateId: mandateId,
            purchaseId: purchaseId,
            recipient: to,
            amount: amount,
            quoteHash: keccak256(abi.encode("quote", purchaseId)),
            deadline: block.timestamp + 10 minutes
        });
    }

    function _sign(uint256 pk, AgentRouterSettlement.PurchaseAuthorization memory a)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = settlement.hashPurchaseAuthorization(a);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _lock(bytes32 mandateId, bytes32 purchaseId, uint256 amount) internal {
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(mandateId, purchaseId, provider, amount);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        settlement.lockPayment(a, sig);
    }

    // ------------------------------------------------------------------ mandates

    function test_CreateMandate_StoresLimits() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.Mandate memory m = settlement.getMandate(id);
        assertEq(m.owner, owner, "owner");
        assertEq(m.sessionKey, sessionKey, "session key");
        assertEq(m.totalLimit, 5 * ONE, "total");
        assertEq(m.perTxLimit, ONE, "perTx");
        assertEq(m.dailyLimit, 2 * ONE, "daily");
        (uint256 rt, uint256 rd, uint256 ptx) = settlement.remaining(id);
        assertEq(rt, 5 * ONE, "remaining total");
        assertEq(rd, 2 * ONE, "remaining today");
        assertEq(ptx, ONE, "per tx");
    }

    function test_CreateMandate_RejectsInvalidLimits() public {
        address[] memory none = new address[](0);
        vm.prank(owner);
        vm.expectRevert(AgentRouterSettlement.InvalidLimits.selector);
        settlement.createMandate(_params(uint128(ONE), uint128(2 * ONE), uint128(2 * ONE), false), none);
    }

    function test_CreateMandate_RejectsPastExpiry() public {
        address[] memory none = new address[](0);
        AgentRouterSettlement.MandateParams memory p = _params(uint128(ONE), uint128(ONE), uint128(ONE), false);
        p.expiresAt = uint64(block.timestamp);
        vm.prank(owner);
        vm.expectRevert(AgentRouterSettlement.InvalidExpiry.selector);
        settlement.createMandate(p, none);
    }

    function test_MandateIdsAreUniquePerOwnerNonce() public {
        bytes32 a = _mandate();
        bytes32 b = _mandate();
        assertTrue(a != b, "distinct mandate ids");
    }

    // ------------------------------------------------------------------ happy path

    function test_LockAndRelease_MovesFundsToRecipient() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("purchase-1");
        _lock(id, pid, 300_000);

        assertEq(token.balanceOf(address(settlement)), 300_000, "escrow balance");
        assertEq(token.balanceOf(owner), 100 * ONE - 300_000, "owner debited");
        AgentRouterSettlement.Escrow memory e = settlement.getEscrow(pid);
        assertTrue(e.status == AgentRouterSettlement.EscrowStatus.Locked, "locked");
        assertEq(e.recipient, provider, "recipient bound");

        vm.prank(operator);
        settlement.releasePayment(pid);
        assertEq(token.balanceOf(provider), 300_000, "provider paid");
        assertEq(token.balanceOf(address(settlement)), 0, "escrow empty");
        assertTrue(settlement.getEscrow(pid).status == AgentRouterSettlement.EscrowStatus.Released, "released");
    }

    function test_PayerCanReleaseOwnEscrow() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(owner);
        settlement.releasePayment(pid);
        assertEq(token.balanceOf(provider), ONE, "released by payer");
    }

    function test_StrangerCannotRelease() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(stranger);
        vm.expectRevert(AgentRouterSettlement.NotAuthorized.selector);
        settlement.releasePayment(pid);
    }

    // ------------------------------------------------------------------ refunds

    function test_RefundReturnsFundsAndCreditsBudget() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(operator);
        settlement.refundPayment(pid, "INVALID_OUTPUT");
        assertEq(token.balanceOf(owner), 100 * ONE, "owner refunded");
        (uint256 rt, uint256 rd,) = settlement.remaining(id);
        assertEq(rt, 5 * ONE, "total credited back");
        assertEq(rd, 2 * ONE, "daily credited back");
    }

    function test_RecipientCanRefund_StrangerCannot() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(stranger);
        vm.expectRevert(AgentRouterSettlement.NotAuthorized.selector);
        settlement.refundPayment(pid, "X");
        vm.prank(provider);
        settlement.refundPayment(pid, "PROVIDER_REFUND");
        assertEq(token.balanceOf(owner), 100 * ONE, "refunded by provider");
    }

    function test_CannotReleaseAfterRefund() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(operator);
        settlement.refundPayment(pid, "X");
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.EscrowNotLocked.selector);
        settlement.releasePayment(pid);
    }

    function test_ReclaimOnlyAfterWindow() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(owner);
        vm.expectRevert(AgentRouterSettlement.EscrowWindowOpen.selector);
        settlement.reclaimExpired(pid);
        vm.warp(block.timestamp + WINDOW);
        vm.prank(stranger);
        vm.expectRevert(AgentRouterSettlement.NotAuthorized.selector);
        settlement.reclaimExpired(pid);
        vm.prank(owner);
        settlement.reclaimExpired(pid);
        assertEq(token.balanceOf(owner), 100 * ONE, "reclaimed");
    }

    // ------------------------------------------------------------------ duplicate settlement / signatures

    function test_DuplicatePurchaseIdRejected() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("same");
        _lock(id, pid, 100_000);
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, pid, provider, 100_000);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.DuplicatePurchase.selector);
        settlement.lockPayment(a, sig);
        assertEq(token.balanceOf(address(settlement)), 100_000, "charged once");
    }

    function test_DuplicateRejectedEvenAfterRefund() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("same");
        _lock(id, pid, 100_000);
        vm.prank(operator);
        settlement.refundPayment(pid, "X");
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, pid, provider, 100_000);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.DuplicatePurchase.selector);
        settlement.lockPayment(a, sig);
    }

    function test_SignatureFromWrongKeyRejected() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), provider, ONE);
        bytes memory sig = _sign(attackerPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.InvalidSignature.selector);
        settlement.lockPayment(a, sig);
    }

    function test_TamperedAmountOrRecipientRejected() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), provider, 100_000);
        bytes memory sig = _sign(sessionPk, a);
        a.amount = 900_000; // operator tries to inflate the amount
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.InvalidSignature.selector);
        settlement.lockPayment(a, sig);
        a.amount = 100_000;
        a.recipient = provider2; // or redirect the payment
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.InvalidSignature.selector);
        settlement.lockPayment(a, sig);
    }

    function test_OnlyOperatorCanLock() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), provider, ONE);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(stranger);
        vm.expectRevert(AgentRouterSettlement.NotOperator.selector);
        settlement.lockPayment(a, sig);
    }

    function test_AuthorizationDeadlineEnforced() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), provider, ONE);
        bytes memory sig = _sign(sessionPk, a);
        vm.warp(a.deadline + 1);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.AuthorizationExpired.selector);
        settlement.lockPayment(a, sig);
    }

    // ------------------------------------------------------------------ limits

    function test_PerTxLimitEnforced() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), provider, ONE + 1);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.PerTxLimitExceeded.selector);
        settlement.lockPayment(a, sig);
    }

    function test_DailyLimitEnforcedAndResetsNextDay() public {
        bytes32 id = _mandate(); // daily 2, perTx 1, total 5
        _lock(id, keccak256("a"), ONE);
        _lock(id, keccak256("b"), ONE);
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("c"), provider, 1);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.DailyLimitExceeded.selector);
        settlement.lockPayment(a, sig);

        vm.warp(block.timestamp + 1 days);
        _lock(id, keccak256("c2"), ONE);
        (uint256 rt, uint256 rd,) = settlement.remaining(id);
        assertEq(rt, 2 * ONE, "total remaining after 3 locks");
        assertEq(rd, ONE, "daily remaining after reset");
    }

    function test_TotalLimitEnforced() public {
        bytes32 id = _mandate();
        for (uint256 i = 0; i < 5; i++) {
            if (i > 0 && i % 2 == 0) vm.warp(block.timestamp + 1 days);
            _lock(id, keccak256(abi.encode(i)), ONE);
        }
        vm.warp(block.timestamp + 1 days);
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("over"), provider, 1);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.TotalLimitExceeded.selector);
        settlement.lockPayment(a, sig);
    }

    function test_InsufficientAllowanceReverts() public {
        bytes32 id = _mandate();
        vm.prank(owner);
        token.approve(address(settlement), 10);
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), provider, ONE);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(
            abi.encodeWithSelector(
                IERC20Errors.ERC20InsufficientAllowance.selector, address(settlement), uint256(10), ONE
            )
        );
        settlement.lockPayment(a, sig);
    }

    // ------------------------------------------------------------------ expiry / revocation

    function test_ExpiredMandateBlocked() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), provider, ONE);
        vm.warp(block.timestamp + 7 days);
        a.deadline = block.timestamp + 1;
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.MandateExpired.selector);
        settlement.lockPayment(a, sig);
        (uint256 rt,,) = settlement.remaining(id);
        assertEq(rt, 0, "nothing remaining after expiry");
    }

    function test_RevokedMandateBlocksFurtherSettlement() public {
        bytes32 id = _mandate();
        _lock(id, keccak256("before"), ONE);
        vm.prank(stranger);
        vm.expectRevert(AgentRouterSettlement.NotMandateOwner.selector);
        settlement.revokeMandate(id);
        vm.prank(owner);
        settlement.revokeMandate(id);

        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("after"), provider, ONE);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.MandateIsRevoked.selector);
        settlement.lockPayment(a, sig);

        // An escrow locked before revocation still resolves.
        vm.prank(operator);
        settlement.releasePayment(keccak256("before"));
        assertEq(token.balanceOf(provider), ONE, "pre-revocation escrow released");
    }

    function test_OwnerCanUpdateLimits_NotBelowSpent() public {
        bytes32 id = _mandate();
        _lock(id, keccak256("a"), ONE);
        vm.prank(owner);
        vm.expectRevert(AgentRouterSettlement.InvalidLimits.selector);
        settlement.updateMandateLimits(id, uint128(ONE / 2), uint128(ONE / 2), uint128(ONE), uint64(block.timestamp + 1 days));
        vm.prank(stranger);
        vm.expectRevert(AgentRouterSettlement.NotMandateOwner.selector);
        settlement.updateMandateLimits(id, uint128(10 * ONE), uint128(ONE), uint128(3 * ONE), uint64(block.timestamp + 1 days));
        vm.prank(owner);
        settlement.updateMandateLimits(id, uint128(10 * ONE), uint128(ONE), uint128(3 * ONE), uint64(block.timestamp + 1 days));
        (uint256 rt, uint256 rd,) = settlement.remaining(id);
        assertEq(rt, 9 * ONE, "updated total");
        assertEq(rd, 2 * ONE, "updated daily");
    }

    // ------------------------------------------------------------------ recipients

    function test_UnregisteredRecipientBlocked() public {
        bytes32 id = _mandate();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p"), stranger, ONE);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.RecipientNotAllowed.selector);
        settlement.lockPayment(a, sig);
    }

    function test_RestrictedMandateOnlyPaysAllowlist() public {
        address[] memory allow = new address[](1);
        allow[0] = provider;
        vm.prank(owner);
        bytes32 id = settlement.createMandate(_params(uint128(5 * ONE), uint128(ONE), uint128(2 * ONE), true), allow);

        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p2"), provider2, ONE);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.RecipientNotAllowed.selector);
        settlement.lockPayment(a, sig);

        _lock(id, keccak256("p1"), ONE); // provider is allowlisted
        assertEq(token.balanceOf(address(settlement)), ONE, "allowlisted recipient locked");
    }

    function test_ReleaseBlockedIfRecipientDeregistered() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(admin);
        settlement.setRecipient(provider, false);
        vm.prank(operator);
        vm.expectRevert(AgentRouterSettlement.RecipientNotAllowed.selector);
        settlement.releasePayment(pid);
        vm.prank(operator);
        settlement.refundPayment(pid, "RECIPIENT_DEREGISTERED");
        assertEq(token.balanceOf(owner), 100 * ONE, "refunded instead");
    }

    // ------------------------------------------------------------------ admin

    function test_OnlyAdminManagesOperatorsAndRecipients() public {
        vm.prank(stranger);
        vm.expectRevert();
        settlement.setOperator(stranger, true);
        vm.prank(stranger);
        vm.expectRevert();
        settlement.setRecipient(stranger, true);
    }

    function test_PauseBlocksNewLocksButNotRelease() public {
        bytes32 id = _mandate();
        bytes32 pid = keccak256("p");
        _lock(id, pid, ONE);
        vm.prank(admin);
        settlement.pause();
        AgentRouterSettlement.PurchaseAuthorization memory a = _auth(id, keccak256("p2"), provider, ONE);
        bytes memory sig = _sign(sessionPk, a);
        vm.prank(operator);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        settlement.lockPayment(a, sig);
        vm.prank(operator);
        settlement.releasePayment(pid);
        assertEq(token.balanceOf(provider), ONE, "release works while paused");
    }

    // ------------------------------------------------------------------ permit

    function test_CreateMandateWithPermit() public {
        uint256 freshPk = 0xF7E5;
        address fresh = vm.addr(freshPk);
        token.mint(fresh, 10 * ONE);
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                fresh,
                address(settlement),
                5 * ONE,
                token.nonces(fresh),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(freshPk, digest);
        address[] memory none = new address[](0);
        vm.prank(fresh);
        bytes32 id = settlement.createMandateWithPermit(
            _params(uint128(5 * ONE), uint128(ONE), uint128(2 * ONE), false), none, 5 * ONE, deadline, v, r, s
        );
        assertEq(token.allowance(fresh, address(settlement)), 5 * ONE, "permit applied");
        assertEq(settlement.getMandate(id).owner, fresh, "mandate owner");
    }
}
