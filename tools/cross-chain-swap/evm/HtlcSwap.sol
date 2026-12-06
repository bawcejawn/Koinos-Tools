// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Koinos Tools hash time lock for cross-chain swaps (koinos-tools-htlc/3), EVM side
/// @notice The other-chain half of a swap with Koinos (an "atomic swap"):
///  - The sender locks coins (the chain's own coin, or a token) for one receiver, with a hashlock: the SHA-256
///    of a 32-byte secret, and a deadline.
///  - Before the deadline, anyone who shows the secret (claim) sends the coins to the receiver, and the secret
///    becomes public. The other side uses the same secret to claim on Koinos.
///  - From the deadline on, anyone can send the coins back to the sender (refund). They can never go anywhere else.
///  - A claim never fails because the payment is refused (a token like USDC can freeze an address or pause all
///    transfers; a contract receiver can refuse coins). The claim is still recorded, so the swap stays fair for the
///    other side, and the payment waits in the contract: anyone can retry it with payOut, and it can only ever go to
///    the receiver. A frozen receiver can't send it elsewhere: the freeze is respected, and nobody else is trapped.
///  - A swap fee: the receiver of a lock gets the amount less 0.15% (FEE_BPS), capped per token (feeCap, in the
///    token's own units, set once when the contract is put on a chain). The fee is fixed when the lock is made, taken
///    only when it is claimed (a refund pays none), and sent to feeTo in the claim itself, so the claimer pays the gas
///    and the fee address never has to send anything. If sending the fee fails, it waits in feesOwed and anyone can
///    send it on with sendFees. feeTo = address(0): no fee.
///  - No owner and no upgrade: feeTo and the caps can never change. Tokens that keep a fee on transfers are refused.
///  - Version 2: version 1 reverted a claim whose payment failed, which still showed the secret (it is in the
///    transaction) and let the other side take both halves of the swap. Version 3 adds the swap fee.
/// Built on the ideas of Koinos Atomic Swaps by fbslo (github.com/fbslo/koinos-atomic-swaps, MIT).

interface IERC20 {
    function balanceOf(address owner) external view returns (uint256);
}

contract HtlcSwap {
    string public constant TEMPLATE = "koinos-tools-htlc/3";
    uint256 public constant FEE_BPS = 15; // 0.15% of each lock, paid by its receiver
    // Kept in storage, not as immutables, so every copy of the contract runs the same code (pages check the code).
    address public feeTo;
    mapping(address => uint256) public feeCap; // the most fee one lock pays, in the token's units; 0 = no cap
    mapping(address => uint256) public feesOwed; // fees whose sending failed: anyone sends them on with sendFees
    uint256 public constant MIN_LOCK = 1 hours;
    uint256 public constant MAX_LOCK = 30 days;

    uint8 internal constant LOCKED = 1;
    uint8 internal constant CLAIMED = 2;
    uint8 internal constant REFUNDED = 3;

    // payout of a claimed lock
    uint8 internal constant PAID = 1;
    uint8 internal constant WAITING = 2; // the token or coin refused the payment: retry with payOut

    struct Lock {
        address sender;
        address receiver;
        address token; // address(0) = the chain's own coin
        uint256 amount;
        bytes32 hashlock;
        uint64 deadline; // unix seconds
        uint64 createdAt;
        uint64 closedAt;
        uint8 state;
        bytes32 secret;
        uint8 payout; // claimed locks: PAID, or WAITING until payOut succeeds
        uint256 fee; // fixed when locked: the receiver gets amount - fee
    }

    uint256 public lockCount;
    mapping(uint256 => Lock) private locks;
    bool private busy;

    event Locked(uint256 indexed id, address indexed sender, address indexed receiver, address token, uint256 amount, bytes32 hashlock, uint64 deadline);
    event Claimed(uint256 indexed id, bytes32 secret);
    event Refunded(uint256 indexed id);
    event PayoutWaiting(uint256 indexed id);
    event PaidOut(uint256 indexed id);
    event FeePaid(uint256 indexed id, address token, uint256 fee);
    event FeeOwed(uint256 indexed id, address token, uint256 fee);
    event FeesSent(address token, uint256 amount);

    /// @param feeTo_ where fees go (address(0): no fee). capTokens / caps: the most fee one lock of that token pays
    /// (address(0) = the chain's own coin). Both are set once, here, and never change.
    constructor(address feeTo_, address[] memory capTokens, uint256[] memory caps) {
        require(capTokens.length == caps.length && capTokens.length <= 20, "caps: one per token, at most 20");
        require(feeTo_ != address(this), "bad fee address");
        feeTo = feeTo_;
        for (uint256 i = 0; i < capTokens.length; i++) {
            require(caps[i] > 0 && feeCap[capTokens[i]] == 0, "caps: each more than 0, each token once");
            feeCap[capTokens[i]] = caps[i];
        }
    }

    /// @notice The fee a new lock of `amount` of `token` would pay (0.15%, at most the token's cap).
    function feeFor(address token, uint256 amount) public view returns (uint256 fee) {
        if (feeTo == address(0)) return 0;
        fee = (amount / 10000) * FEE_BPS + ((amount % 10000) * FEE_BPS) / 10000;
        uint256 cap = feeCap[token];
        if (cap != 0 && fee > cap) fee = cap;
    }

    modifier once() {
        require(!busy, "busy: try again");
        busy = true;
        _;
        busy = false;
    }

    function getLock(uint256 id) external view returns (Lock memory) {
        require(id != 0 && id <= lockCount, "no lock with that number");
        return locks[id];
    }

    /// @notice Lock `amount` of `token` (address(0) for the chain's own coin, sent as the value) for `receiver`.
    function lock(address receiver, address token, uint256 amount, bytes32 hashlock, uint64 deadline) external payable once returns (uint256 id) {
        require(receiver != address(0) && receiver != msg.sender && receiver != address(this) && receiver != feeTo, "bad receiver");
        require(amount > 0, "the amount must be more than 0");
        require(deadline >= block.timestamp + MIN_LOCK, "the deadline must be at least 1 hour away");
        require(deadline <= block.timestamp + MAX_LOCK, "the deadline can be at most 30 days away");
        if (token == address(0)) {
            require(msg.value == amount, "send exactly the amount");
        } else {
            require(msg.value == 0, "send no coins with a token lock");
            require(token.code.length > 0 && token != address(this), "token must be a token contract");
            uint256 before = IERC20(token).balanceOf(address(this));
            _call(token, abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amount)); // transferFrom
            uint256 got = IERC20(token).balanceOf(address(this)) - before;
            require(got == amount, "this token did not deliver the full amount (a fee on transfers?): it can't be used here");
        }
        id = ++lockCount;
        locks[id] = Lock(msg.sender, receiver, token, amount, hashlock, deadline, uint64(block.timestamp), 0, LOCKED, bytes32(0), 0, feeFor(token, amount));
        emit Locked(id, msg.sender, receiver, token, amount, hashlock, deadline);
    }

    /// @notice Anyone, before the deadline: show the secret; the receiver gets the coins. If the token or coin
    /// refuses the payment right now (a frozen address, paused transfers), the claim still counts and the payment
    /// waits for payOut.
    function claim(uint256 id, bytes32 secret) external once {
        Lock storage l = locks[id];
        require(l.state == LOCKED, "no open lock with that number");
        require(block.timestamp < l.deadline, "the deadline has passed: this lock can only be refunded now");
        require(sha256(abi.encodePacked(secret)) == l.hashlock, "wrong secret");
        l.state = CLAIMED;
        l.secret = secret;
        l.closedAt = uint64(block.timestamp);
        emit Claimed(id, secret);
        if (_tryPay(l.token, l.receiver, l.amount - l.fee)) {
            l.payout = PAID;
        } else {
            l.payout = WAITING;
            emit PayoutWaiting(id);
        }
        if (l.fee > 0) {
            if (_tryPay(l.token, feeTo, l.fee)) {
                emit FeePaid(id, l.token, l.fee);
            } else {
                feesOwed[l.token] += l.fee;
                emit FeeOwed(id, l.token, l.fee);
            }
        }
    }

    /// @notice Anyone: send fees that could not be sent in their claim on to feeTo (they can go nowhere else).
    function sendFees(address token) external once {
        uint256 owed = feesOwed[token];
        require(owed > 0, "no fees waiting for that token");
        feesOwed[token] = 0;
        emit FeesSent(token, owed);
        _pay(token, feeTo, owed);
    }

    /// @notice Anyone: retry a claimed lock's waiting payment. It can only go to the lock's receiver.
    function payOut(uint256 id) external once {
        Lock storage l = locks[id];
        require(l.state == CLAIMED && l.payout == WAITING, "no waiting payment for that lock");
        l.payout = PAID;
        emit PaidOut(id);
        _pay(l.token, l.receiver, l.amount - l.fee);
    }

    /// @notice Anyone, from the deadline on: the sender gets the coins back.
    function refund(uint256 id) external once {
        Lock storage l = locks[id];
        require(l.state == LOCKED, "no open lock with that number");
        require(block.timestamp >= l.deadline, "not yet: refunds open at the deadline");
        l.state = REFUNDED;
        l.closedAt = uint64(block.timestamp);
        emit Refunded(id);
        _pay(l.token, l.sender, l.amount);
    }

    // Gas the payment gets inside a claim: fixed, so a caller can't tune the gas limit to make a payment fail on
    // purpose (USDC is a proxy, so the 63/64 rule applies more than once), and a receiver that burns gas only burns
    // this much. A plain USDC transfer uses well under half of it; the page checks the token first (eth_call of the
    // transfer with half of PAY_GAS).
    uint256 public constant PAY_GAS = 200000;
    uint256 public constant BALANCE_GAS = 50000; // each balanceOf read around it

    // A call that copies at most 32 bytes of the answer, so a token or receiver can't run the claim out of gas with
    // a huge answer (Solidity would copy all of it into memory). word: the first 32 bytes, when there are that many.
    function _boundedCall(address target, uint256 callGas, uint256 value, bytes memory data) private returns (bool ok, uint256 size, uint256 word) {
        assembly {
            ok := call(callGas, target, value, add(data, 32), mload(data), 0, 0)
            size := returndatasize()
            if gt(size, 31) {
                returndatacopy(0, 0, 32)
                word := mload(0)
            }
        }
    }

    // A token's balance of this contract, or ok=false if the token won't say (it reverted or answered garbage).
    function _balance(address token) private view returns (bool ok, uint256 value) {
        bytes memory data = abi.encodeWithSelector(0x70a08231, address(this)); // balanceOf
        uint256 size;
        assembly {
            ok := staticcall(BALANCE_GAS, token, add(data, 32), mload(data), 0, 0)
            size := returndatasize()
            if gt(size, 31) {
                returndatacopy(0, 0, 32)
                value := mload(0)
            }
        }
        if (!ok || size < 32) return (false, 0);
    }

    // Pays, or answers false if the token or coin refused it (a frozen address, paused transfers, a receiver that
    // refuses coins or runs out of its gas, a transfer that reverts or answers false or oddly, a balanceOf that
    // fails before the payment). Such a refusal becomes a waiting payment, never a failed claim: by now the secret
    // is in the transaction. The only reverts left:
    //  - too little gas sent for the fixed payment gas (the caller's own choice; it can't be tuned to force "waiting");
    //  - a token whose balance read fails AFTER the transfer, or whose balance went up or moved a DIFFERENT amount
    //    than asked: not knowing what moved, marking it paid or waiting could pay twice from other locks' coins.
    // A token off the mainnet list can always make a claim revert this way; that is why mainnet lists its tokens.
    function _tryPay(address token, address to, uint256 amount) private returns (bool) {
        require(gasleft() > ((PAY_GAS + 2 * BALANCE_GAS) * 64) / 63 + 60000, "not enough gas: send the claim again with more gas");
        if (token == address(0)) {
            (bool sent, , ) = _boundedCall(to, PAY_GAS, amount, "");
            return sent;
        }
        (bool okBefore, uint256 before) = _balance(token);
        if (!okBefore) return false;
        _boundedCall(token, PAY_GAS, 0, abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
        (bool okAfter, uint256 afterPay) = _balance(token);
        require(okAfter && afterPay <= before, "the token moved a different amount");
        uint256 moved = before - afterPay;
        // the balance decides, not the answer: a token that paid but answered oddly still paid; one that "succeeded"
        // but moved nothing refused
        if (moved == amount) return true;
        require(moved == 0, "the token moved a different amount");
        return false;
    }

    function _pay(address token, address to, uint256 amount) private {
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            require(ok, "sending the coins failed");
        } else {
            uint256 before = IERC20(token).balanceOf(address(this));
            _call(token, abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
            require(before - IERC20(token).balanceOf(address(this)) == amount, "the token moved a different amount");
        }
    }

    // A token call that works with tokens that return nothing (like USDT) and with ones that return a bool.
    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "token transfer failed");
    }
}
