// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title AgentRouterSettlement
/// @author AgentRouter (Aevum Builder Challenge #1)
/// @notice On-chain spending mandates and per-purchase escrow for autonomous AI-agent purchases paid in tUSD8
///         on QDay Aevum Testnet.
///
/// Model
/// - An agent owner (human wallet) creates a *mandate* that authorizes one agent *session key* to spend the
///   owner's tUSD8 within hard limits: total budget, per-transaction cap, rolling daily cap, expiry, and an
///   optional recipient allowlist. The owner keeps custody: funds move only through `transferFrom` at lock time.
/// - For every purchase the session key signs an EIP-712 `PurchaseAuthorization` bound to a unique purchase id,
///   recipient, amount and quote hash. An AgentRouter *operator* (relayer) submits it and pays gas.
///   Neither key alone can move funds, and both together cannot exceed the mandate's limits.
/// - Locked funds sit in escrow. They can only go to the bound recipient (release, after delivery is validated)
///   or back to the payer (refund, or reclaim after the escrow window). No address can redirect them.
/// - Every purchase id can be used once, ever, which prevents duplicate settlement.
///
/// This contract is a project-deployed, EVM-compatible fallback for scoped session keys / spending limits.
/// It is NOT an official QDay native smart-account or session-key module.
contract AgentRouterSettlement is EIP712, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------------------------------------------

    bytes32 public constant PURCHASE_AUTHORIZATION_TYPEHASH = keccak256(
        "PurchaseAuthorization(bytes32 mandateId,bytes32 purchaseId,address recipient,uint256 amount,bytes32 quoteHash,uint256 deadline)"
    );

    struct MandateParams {
        address sessionKey;
        uint128 totalLimit;
        uint128 perTxLimit;
        uint128 dailyLimit;
        uint64 expiresAt;
        bool restrictRecipients;
    }

    struct Mandate {
        address owner;
        address sessionKey;
        uint64 expiresAt;
        bool revoked;
        bool restrictRecipients;
        uint128 totalLimit;
        uint128 spent; // locked + released; refunds are credited back
        uint128 perTxLimit;
        uint128 dailyLimit;
        uint128 spentToday;
        uint64 dayIndex;
    }

    struct PurchaseAuthorization {
        bytes32 mandateId;
        bytes32 purchaseId;
        address recipient;
        uint256 amount;
        bytes32 quoteHash;
        uint256 deadline;
    }

    enum EscrowStatus {
        None,
        Locked,
        Released,
        Refunded
    }

    struct Escrow {
        bytes32 mandateId;
        address payer;
        address recipient;
        uint128 amount;
        uint64 lockedAt;
        EscrowStatus status;
        bytes32 quoteHash;
    }

    // ---------------------------------------------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------------------------------------------

    IERC20 public immutable token;
    /// @notice Seconds after lock after which the payer may reclaim an escrow that was neither released nor refunded.
    uint64 public immutable escrowWindow;

    mapping(bytes32 mandateId => Mandate) private _mandates;
    mapping(bytes32 mandateId => mapping(address recipient => bool)) public mandateRecipientAllowed;
    mapping(address owner => uint256) public mandateNonce;
    mapping(bytes32 purchaseId => Escrow) private _escrows;
    mapping(address => bool) public isOperator;
    /// @notice Provider payout addresses verified by AgentRouter (confirmation of payee).
    mapping(address => bool) public isRegisteredRecipient;

    // ---------------------------------------------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------------------------------------------

    event MandateCreated(
        bytes32 indexed mandateId,
        address indexed owner,
        address indexed sessionKey,
        uint128 totalLimit,
        uint128 perTxLimit,
        uint128 dailyLimit,
        uint64 expiresAt,
        bool restrictRecipients
    );
    event MandateUpdated(
        bytes32 indexed mandateId, uint128 totalLimit, uint128 perTxLimit, uint128 dailyLimit, uint64 expiresAt
    );
    event MandateRecipientSet(bytes32 indexed mandateId, address indexed recipient, bool allowed);
    event MandateRevoked(bytes32 indexed mandateId, address indexed owner);
    event PaymentLocked(
        bytes32 indexed purchaseId,
        bytes32 indexed mandateId,
        address indexed recipient,
        address payer,
        uint256 amount,
        bytes32 quoteHash
    );
    event PaymentReleased(bytes32 indexed purchaseId, address indexed recipient, uint256 amount);
    event PaymentRefunded(bytes32 indexed purchaseId, address indexed payer, uint256 amount, bytes32 reason);
    event OperatorSet(address indexed operator, bool allowed);
    event RecipientRegistered(address indexed recipient, bool allowed);

    // ---------------------------------------------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------------------------------------------

    error ZeroAddress();
    error InvalidLimits();
    error InvalidExpiry();
    error MandateNotFound();
    error NotMandateOwner();
    error MandateIsRevoked();
    error MandateExpired();
    error AuthorizationExpired();
    error InvalidSignature();
    error NotOperator();
    error DuplicatePurchase();
    error ZeroAmount();
    error PerTxLimitExceeded();
    error TotalLimitExceeded();
    error DailyLimitExceeded();
    error RecipientNotAllowed();
    error EscrowNotLocked();
    error NotAuthorized();
    error EscrowWindowOpen();

    // ---------------------------------------------------------------------------------------------------------
    // Constructor / admin
    // ---------------------------------------------------------------------------------------------------------

    constructor(IERC20 token_, address admin, address operator_, uint64 escrowWindow_)
        EIP712("AgentRouterSettlement", "1")
        Ownable(admin)
    {
        if (address(token_) == address(0) || operator_ == address(0)) revert ZeroAddress();
        if (escrowWindow_ < 5 minutes) revert InvalidLimits();
        token = token_;
        escrowWindow = escrowWindow_;
        isOperator[operator_] = true;
        emit OperatorSet(operator_, true);
    }

    modifier onlyOperator() {
        if (!isOperator[msg.sender]) revert NotOperator();
        _;
    }

    function setOperator(address operator_, bool allowed) external onlyOwner {
        if (operator_ == address(0)) revert ZeroAddress();
        isOperator[operator_] = allowed;
        emit OperatorSet(operator_, allowed);
    }

    /// @notice Register or deregister a verified provider payout address.
    function setRecipient(address recipient, bool allowed) external onlyOwner {
        if (recipient == address(0)) revert ZeroAddress();
        isRegisteredRecipient[recipient] = allowed;
        emit RecipientRegistered(recipient, allowed);
    }

    /// @notice Emergency stop for new locks and new mandates. Release, refund and reclaim keep working.
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ---------------------------------------------------------------------------------------------------------
    // Mandates (owner-controlled)
    // ---------------------------------------------------------------------------------------------------------

    function createMandate(MandateParams calldata p, address[] calldata recipients)
        external
        whenNotPaused
        returns (bytes32 mandateId)
    {
        mandateId = _createMandate(p, recipients);
    }

    /// @notice Same as `createMandate`, but first applies an EIP-2612 permit so approval and mandate creation
    ///         happen in one transaction. A failed permit (e.g. front-run) is ignored; `lockPayment` still
    ///         requires a sufficient allowance.
    function createMandateWithPermit(
        MandateParams calldata p,
        address[] calldata recipients,
        uint256 permitValue,
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external whenNotPaused returns (bytes32 mandateId) {
        try IERC20Permit(address(token)).permit(msg.sender, address(this), permitValue, permitDeadline, v, r, s) {}
            catch {}
        mandateId = _createMandate(p, recipients);
    }

    function _createMandate(MandateParams calldata p, address[] calldata recipients)
        internal
        returns (bytes32 mandateId)
    {
        if (p.sessionKey == address(0)) revert ZeroAddress();
        if (p.totalLimit == 0 || p.perTxLimit == 0 || p.dailyLimit == 0) revert InvalidLimits();
        if (p.perTxLimit > p.totalLimit || p.perTxLimit > p.dailyLimit) revert InvalidLimits();
        if (p.expiresAt <= block.timestamp) revert InvalidExpiry();

        mandateId = keccak256(
            abi.encode(block.chainid, address(this), msg.sender, p.sessionKey, mandateNonce[msg.sender]++)
        );

        Mandate storage m = _mandates[mandateId];
        m.owner = msg.sender;
        m.sessionKey = p.sessionKey;
        m.expiresAt = p.expiresAt;
        m.restrictRecipients = p.restrictRecipients;
        m.totalLimit = p.totalLimit;
        m.perTxLimit = p.perTxLimit;
        m.dailyLimit = p.dailyLimit;
        m.dayIndex = _today();

        emit MandateCreated(
            mandateId, msg.sender, p.sessionKey, p.totalLimit, p.perTxLimit, p.dailyLimit, p.expiresAt, p.restrictRecipients
        );

        for (uint256 i = 0; i < recipients.length; i++) {
            if (recipients[i] == address(0)) revert ZeroAddress();
            mandateRecipientAllowed[mandateId][recipients[i]] = true;
            emit MandateRecipientSet(mandateId, recipients[i], true);
        }
    }

    function updateMandateLimits(
        bytes32 mandateId,
        uint128 totalLimit,
        uint128 perTxLimit,
        uint128 dailyLimit,
        uint64 expiresAt
    ) external {
        Mandate storage m = _ownedActiveMandate(mandateId);
        if (totalLimit == 0 || perTxLimit == 0 || dailyLimit == 0) revert InvalidLimits();
        if (perTxLimit > totalLimit || perTxLimit > dailyLimit || totalLimit < m.spent) revert InvalidLimits();
        if (expiresAt <= block.timestamp) revert InvalidExpiry();
        m.totalLimit = totalLimit;
        m.perTxLimit = perTxLimit;
        m.dailyLimit = dailyLimit;
        m.expiresAt = expiresAt;
        emit MandateUpdated(mandateId, totalLimit, perTxLimit, dailyLimit, expiresAt);
    }

    function setMandateRecipient(bytes32 mandateId, address recipient, bool allowed) external {
        _ownedActiveMandate(mandateId);
        if (recipient == address(0)) revert ZeroAddress();
        mandateRecipientAllowed[mandateId][recipient] = allowed;
        emit MandateRecipientSet(mandateId, recipient, allowed);
    }

    /// @notice Permanently revoke a mandate. No further locks are possible. Existing escrows still resolve.
    function revokeMandate(bytes32 mandateId) external {
        Mandate storage m = _mandates[mandateId];
        if (m.owner == address(0)) revert MandateNotFound();
        if (m.owner != msg.sender) revert NotMandateOwner();
        if (m.revoked) revert MandateIsRevoked();
        m.revoked = true;
        emit MandateRevoked(mandateId, msg.sender);
    }

    function _ownedActiveMandate(bytes32 mandateId) internal view returns (Mandate storage m) {
        m = _mandates[mandateId];
        if (m.owner == address(0)) revert MandateNotFound();
        if (m.owner != msg.sender) revert NotMandateOwner();
        if (m.revoked) revert MandateIsRevoked();
    }

    // ---------------------------------------------------------------------------------------------------------
    // Purchases
    // ---------------------------------------------------------------------------------------------------------

    /// @notice Lock `auth.amount` tUSD8 from the mandate owner into escrow for one purchase.
    function lockPayment(PurchaseAuthorization calldata auth, bytes calldata signature)
        external
        onlyOperator
        whenNotPaused
        nonReentrant
    {
        Mandate storage m = _mandates[auth.mandateId];
        if (m.owner == address(0)) revert MandateNotFound();
        if (m.revoked) revert MandateIsRevoked();
        if (block.timestamp >= m.expiresAt) revert MandateExpired();
        if (block.timestamp > auth.deadline) revert AuthorizationExpired();
        if (_escrows[auth.purchaseId].status != EscrowStatus.None) revert DuplicatePurchase();
        if (auth.amount == 0) revert ZeroAmount();
        if (auth.amount > m.perTxLimit) revert PerTxLimitExceeded();
        if (auth.recipient == address(0) || !isRegisteredRecipient[auth.recipient]) revert RecipientNotAllowed();
        if (m.restrictRecipients && !mandateRecipientAllowed[auth.mandateId][auth.recipient]) {
            revert RecipientNotAllowed();
        }

        uint64 today = _today();
        if (m.dayIndex != today) {
            m.dayIndex = today;
            m.spentToday = 0;
        }
        uint128 amount = uint128(auth.amount); // safe: amount <= perTxLimit (uint128)
        if (uint256(m.spent) + amount > m.totalLimit) revert TotalLimitExceeded();
        if (uint256(m.spentToday) + amount > m.dailyLimit) revert DailyLimitExceeded();

        address signer = ECDSA.recover(hashPurchaseAuthorization(auth), signature);
        if (signer != m.sessionKey) revert InvalidSignature();

        m.spent += amount;
        m.spentToday += amount;
        _escrows[auth.purchaseId] = Escrow({
            mandateId: auth.mandateId,
            payer: m.owner,
            recipient: auth.recipient,
            amount: amount,
            lockedAt: uint64(block.timestamp),
            status: EscrowStatus.Locked,
            quoteHash: auth.quoteHash
        });

        token.safeTransferFrom(m.owner, address(this), amount);
        emit PaymentLocked(auth.purchaseId, auth.mandateId, auth.recipient, m.owner, amount, auth.quoteHash);
    }

    /// @notice Release escrow to the bound recipient after the delivered result was validated.
    function releasePayment(bytes32 purchaseId) external nonReentrant {
        Escrow storage e = _escrows[purchaseId];
        if (e.status != EscrowStatus.Locked) revert EscrowNotLocked();
        if (!isOperator[msg.sender] && msg.sender != e.payer) revert NotAuthorized();
        if (!isRegisteredRecipient[e.recipient]) revert RecipientNotAllowed();
        e.status = EscrowStatus.Released;
        token.safeTransfer(e.recipient, e.amount);
        emit PaymentReleased(purchaseId, e.recipient, e.amount);
    }

    /// @notice Refund escrow to the payer (failed delivery, invalid output, provider-initiated refund).
    function refundPayment(bytes32 purchaseId, bytes32 reason) external nonReentrant {
        Escrow storage e = _escrows[purchaseId];
        if (e.status != EscrowStatus.Locked) revert EscrowNotLocked();
        if (!isOperator[msg.sender] && msg.sender != e.recipient) revert NotAuthorized();
        _refund(purchaseId, e, reason);
    }

    /// @notice Payer safety valve: reclaim an escrow that was not resolved within `escrowWindow`.
    function reclaimExpired(bytes32 purchaseId) external nonReentrant {
        Escrow storage e = _escrows[purchaseId];
        if (e.status != EscrowStatus.Locked) revert EscrowNotLocked();
        if (msg.sender != e.payer) revert NotAuthorized();
        if (block.timestamp < uint256(e.lockedAt) + escrowWindow) revert EscrowWindowOpen();
        _refund(purchaseId, e, bytes32("RECLAIMED_AFTER_WINDOW"));
    }

    function _refund(bytes32 purchaseId, Escrow storage e, bytes32 reason) internal {
        e.status = EscrowStatus.Refunded;
        Mandate storage m = _mandates[e.mandateId];
        // Credit the budget back. The daily counter is only credited when the refund happens on the lock day.
        m.spent -= e.amount;
        if (m.dayIndex == uint64(uint256(e.lockedAt) / 1 days)) {
            m.spentToday = m.spentToday > e.amount ? m.spentToday - e.amount : 0;
        }
        token.safeTransfer(e.payer, e.amount);
        emit PaymentRefunded(purchaseId, e.payer, e.amount, reason);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------------------

    function hashPurchaseAuthorization(PurchaseAuthorization calldata auth) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    PURCHASE_AUTHORIZATION_TYPEHASH,
                    auth.mandateId,
                    auth.purchaseId,
                    auth.recipient,
                    auth.amount,
                    auth.quoteHash,
                    auth.deadline
                )
            )
        );
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function getMandate(bytes32 mandateId) external view returns (Mandate memory) {
        return _mandates[mandateId];
    }

    function getEscrow(bytes32 purchaseId) external view returns (Escrow memory) {
        return _escrows[purchaseId];
    }

    /// @notice Remaining spendable amounts for a mandate right now (0 when revoked or expired).
    function remaining(bytes32 mandateId)
        external
        view
        returns (uint256 remainingTotal, uint256 remainingToday, uint256 perTxLimit)
    {
        Mandate storage m = _mandates[mandateId];
        if (m.owner == address(0) || m.revoked || block.timestamp >= m.expiresAt) return (0, 0, 0);
        remainingTotal = m.totalLimit - m.spent;
        uint256 spentToday = m.dayIndex == _today() ? m.spentToday : 0;
        remainingToday = m.dailyLimit > spentToday ? m.dailyLimit - spentToday : 0;
        perTxLimit = m.perTxLimit;
    }

    function _today() internal view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }
}
