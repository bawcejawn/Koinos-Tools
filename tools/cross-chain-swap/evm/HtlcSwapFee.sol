// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title A Few Pools hash time lock with a swap fee (afp-htlc-fee/3), EVM side
/// @notice HtlcSwap (koinos-tools-htlc/4) with one change: a swap that goes through pays a small fee to a fee wallet.
///  - The sender sets the lock's fee when locking: at most 0.15% of the amount (FEE_BPS). The page sets it (A Few
///    Pools: 0.15%, less when the $ cap applies). The fee is part of the amount, so the sender locks exactly `amount`.
///  - A claim pays the receiver `amount - fee` and pays `fee` to feeTo, in the same transaction. A refund returns the
///    whole amount: no fee unless the swap goes through.
///  - feeTo is set once when the contract is put on a chain and can never change. Fees pile up in that wallet; nothing
///    is kept for the fee in this contract. There is still no owner and no upgrade: nobody can move a lock's coins
///    anywhere but its receiver (and the fee) or its sender.
///  - From the deadline on, the sender can also send a refund to another wallet of theirs (refundTo, AB-115), for
///    when their own address can't receive the coins any more. A payment that arrives short (a token that taxes
///    transfers) is recorded with PaidShort; it never stops a claim, because a refused claim still shows the secret.
///  - A fee payment that is refused (a frozen fee wallet, paused transfers) never stops a claim: it waits, like the
///    receiver's payment, and anyone can retry it with payOutFee. It can only ever go to feeTo.
/// Built on the ideas of Koinos Atomic Swaps by fbslo (github.com/fbslo/koinos-atomic-swaps, MIT).

interface IERC20 {
    function balanceOf(address owner) external view returns (uint256);
}

contract HtlcSwapFee {
    string public constant TEMPLATE = "afp-htlc-fee/3";
    uint256 public constant FEE_BPS = 15; // at most 0.15% of a lock's amount
    // the fee wallet: set once by the constructor, never changed (a plain variable, not immutable, so the deployed code
    // is the same on every chain and every deployment, and the page checks the code and this value separately)
    // slither-disable-next-line immutable-states
    address public feeTo;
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
        uint256 fee; // paid to feeTo on a claim, out of amount
        uint8 feePayout; // claimed locks with a fee: PAID, or WAITING until payOutFee succeeds
    }

    constructor(address feeWallet) {
        require(feeWallet != address(0), "a fee wallet is needed");
        feeTo = feeWallet;
    }

    uint256 public lockCount;
    mapping(uint256 => Lock) private locks;
    bool private busy;
    // AB-149: a sender locks with a hashlock once. One secret could otherwise open two locks of the same sender (a
    // taker who reopens the offer and locks again), and the other side pays out only once.
    mapping(address => mapping(bytes32 => bool)) public hashlockUsed;

    event Locked(uint256 indexed id, address indexed sender, address indexed receiver, address token, uint256 amount, bytes32 hashlock, uint64 deadline, uint256 fee);
    event Claimed(uint256 indexed id, bytes32 secret);
    event Refunded(uint256 indexed id);
    event RefundedTo(uint256 indexed id, address to); // the sender sent their refund to another wallet (AB-115)
    event PaidShort(uint256 indexed id, address indexed to, uint256 received); // `to` got less than was sent (AB-115)
    event PayoutWaiting(uint256 indexed id);
    event PaidOut(uint256 indexed id);
    event FeeWaiting(uint256 indexed id);
    event FeePaidOut(uint256 indexed id);

    modifier once() {
        require(!busy, "busy: try again");
        busy = true;
        _;
        busy = false;
    }

    function getLock(uint256 id) external view returns (Lock memory) {
        return locks[_id(id)];
    }

    // Only lock numbers 1..lockCount are ever read or changed (audit AB-101): a hidden record above the count, written
    // by other creation code before this runtime code was put at the address, is never used. Such creation code could
    // also have written lockCount, so the address to use must still be pinned or its creation transaction checked.
    function _id(uint256 id) private view returns (uint256) {
        require(id != 0 && id <= lockCount, "no lock with that number");
        return id;
    }

    /// @notice Lock `amount` of `token` (address(0) for the chain's own coin, sent as the value) for `receiver`. On a
    /// claim, `fee` of it goes to feeTo and the rest to the receiver; a refund returns all of it.
    function lock(address receiver, address token, uint256 amount, bytes32 hashlock, uint64 deadline, uint256 fee) external payable once returns (uint256 id) {
        require(receiver != address(0) && receiver != msg.sender && receiver != address(this), "bad receiver");
        require(receiver != feeTo, "bad receiver");
        require(amount > 0, "the amount must be more than 0");
        require(!hashlockUsed[msg.sender][hashlock], "you locked with this hashlock before: one lock per secret");
        hashlockUsed[msg.sender][hashlock] = true;
        require(fee <= (amount * FEE_BPS) / 10000, "the fee can be at most 0.15% of the amount");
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
        locks[id] = Lock(msg.sender, receiver, token, amount, hashlock, deadline, uint64(block.timestamp), 0, LOCKED, bytes32(0), 0, fee, 0);
        emit Locked(id, msg.sender, receiver, token, amount, hashlock, deadline, fee);
    }

    /// @notice Anyone, before the deadline: show the secret; the receiver gets the coins. If the token or coin
    /// refuses the payment right now (a frozen address, paused transfers), the claim still counts and the payment
    /// waits for payOut.
    function claim(uint256 id, bytes32 secret) external once {
        Lock storage l = locks[_id(id)];
        require(l.state == LOCKED, "no open lock with that number");
        require(block.timestamp < l.deadline, "the deadline has passed: this lock can only be refunded now");
        require(sha256(abi.encodePacked(secret)) == l.hashlock, "wrong secret");
        // two payments (the receiver's and the fee): gas for both up front, so the first one can't leave the second
        // short whatever it burns; a claim sent with less reverts as a whole and can't be forced into "waiting"
        if (l.fee > 0) require(gasleft() > 2 * PAY_RESERVE + 60000, "not enough gas: send the claim again with more gas");
        l.state = CLAIMED;
        l.secret = secret;
        l.closedAt = uint64(block.timestamp);
        emit Claimed(id, secret);
        if (_tryPay(id, l.token, l.receiver, l.amount - l.fee)) {
            l.payout = PAID;
        } else {
            l.payout = WAITING;
            emit PayoutWaiting(id);
        }
        if (l.fee > 0) {
            if (_tryPay(id, l.token, feeTo, l.fee)) {
                l.feePayout = PAID;
            } else {
                l.feePayout = WAITING;
                emit FeeWaiting(id);
            }
        }
    }

    /// @notice Anyone: retry a claimed lock's waiting payment. It can only go to the lock's receiver.
    function payOut(uint256 id) external once {
        Lock storage l = locks[_id(id)];
        require(l.state == CLAIMED && l.payout == WAITING, "no waiting payment for that lock");
        l.payout = PAID;
        emit PaidOut(id);
        _pay(id, l.token, l.receiver, l.amount - l.fee);
    }

    /// @notice Anyone: retry a claimed lock's waiting fee payment. It can only go to feeTo.
    function payOutFee(uint256 id) external once {
        Lock storage l = locks[_id(id)];
        require(l.state == CLAIMED && l.feePayout == WAITING, "no waiting fee for that lock");
        l.feePayout = PAID;
        emit FeePaidOut(id);
        _pay(id, l.token, feeTo, l.fee);
    }

    /// @notice Anyone, from the deadline on: the sender gets the coins back.
    function refund(uint256 id) external once {
        Lock storage l = locks[_id(id)];
        require(l.state == LOCKED, "no open lock with that number");
        require(block.timestamp >= l.deadline, "not yet: refunds open at the deadline");
        l.state = REFUNDED;
        l.closedAt = uint64(block.timestamp);
        emit Refunded(id);
        _pay(id, l.token, l.sender, l.amount);
    }

    /// @notice The sender only, from the deadline on: the coins go back to `to`, another wallet of theirs, for when
    /// the sender's own address can't receive them any more (a token like USDC froze it) (AB-115). No fee.
    function refundTo(uint256 id, address to) external once {
        Lock storage l = locks[_id(id)];
        require(msg.sender == l.sender, "only the sender can send the refund to another wallet");
        require(l.state == LOCKED, "no open lock with that number");
        require(block.timestamp >= l.deadline, "not yet: refunds open at the deadline");
        require(to != address(0) && to != address(this), "bad wallet");
        l.state = REFUNDED;
        l.closedAt = uint64(block.timestamp);
        emit Refunded(id);
        emit RefundedTo(id, to);
        _pay(id, l.token, to, l.amount);
    }

    // Gas the payment gets inside a claim: fixed, so a caller can't tune the gas limit to make a payment fail on
    // purpose (USDC is a proxy, so the 63/64 rule applies more than once), and a receiver that burns gas only burns
    // this much. A plain USDC transfer uses well under half of it; the page checks the token first (eth_call of the
    // transfer with half of PAY_GAS).
    uint256 public constant PAY_GAS = 200000;
    uint256 public constant BALANCE_GAS = 50000; // each balanceOf read around it (this contract's and the payee's)
    // gas one payment needs when it starts: its fixed gas and four balance reads (63/64 rule), plus room for the rest
    uint256 internal constant PAY_RESERVE = ((PAY_GAS + 4 * BALANCE_GAS) * 64) / 63 + 60000;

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
        return _balanceAt(token, address(this));
    }

    // A token's balance of `who`, or ok=false if the token won't say. Bounded gas and answer size.
    function _balanceAt(address token, address who) private view returns (bool ok, uint256 value) {
        bytes memory data = abi.encodeWithSelector(0x70a08231, who); // balanceOf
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
    function _tryPay(uint256 id, address token, address to, uint256 amount) private returns (bool) {
        if (amount == 0) return true; // nothing to move (a lock whose whole amount is its fee can't happen: fee <= 0.15%)
        require(gasleft() > PAY_RESERVE, "not enough gas: send the claim again with more gas");
        if (token == address(0)) {
            (bool sent, , ) = _boundedCall(to, PAY_GAS, amount, "");
            return sent;
        }
        (bool okBefore, uint256 before) = _balance(token);
        if (!okBefore) return false;
        (bool okTo, uint256 toBefore) = _balanceAt(token, to);
        _boundedCall(token, PAY_GAS, 0, abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
        (bool okAfter, uint256 afterPay) = _balance(token);
        require(okAfter && afterPay <= before, "the token moved a different amount");
        uint256 moved = before - afterPay;
        // the balance decides, not the answer: a token that paid but answered oddly still paid; one that "succeeded"
        // but moved nothing refused
        if (moved == amount) {
            // AB-115: record when `to` got less than was sent (a token that taxes transfers out). The claim is never
            // refused for it: a refused claim still shows the secret, and the receiver would lose everything.
            (bool okToAfter, uint256 toAfter) = _balanceAt(token, to);
            if (okTo && okToAfter) {
                uint256 received = toAfter > toBefore ? toAfter - toBefore : 0;
                if (received < amount) emit PaidShort(id, to, received);
            }
            return true;
        }
        // AB-152: some, but not all, of the amount left (share rounding, a fee on transfers out). The secret is in this
        // transaction, so the claim must not revert: it counts as paid with what left, recorded with PaidShort. What
        // stayed behind is this lock's own and never pays another lock. Only "more than the amount" still reverts.
        if (moved > 0 && moved < amount) {
            (bool okToShort, uint256 toShort) = _balanceAt(token, to);
            emit PaidShort(id, to, okTo && okToShort && toShort > toBefore ? toShort - toBefore : 0);
            return true;
        }
        require(moved == 0, "the token moved more than the amount");
        return false;
    }

    // Pays outside a claim (payOut, refunds): any refusal reverts, nothing is secret here. A payment that arrives
    // short (a token that taxes transfers) is recorded with PaidShort, like in a claim (AB-115).
    function _pay(uint256 id, address token, address to, uint256 amount) private {
        if (token == address(0)) {
            // `to` is the lock's sender, its receiver, or a wallet the sender named in refundTo (AB-115): never anyone else
            // slither-disable-next-line arbitrary-send-eth
            (bool ok, ) = to.call{value: amount}("");
            require(ok, "sending the coins failed");
        } else {
            uint256 before = IERC20(token).balanceOf(address(this));
            (bool okTo, uint256 toBefore) = _balanceAt(token, to);
            _call(token, abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
            require(before - IERC20(token).balanceOf(address(this)) == amount, "the token moved a different amount");
            // enough gas left for the record, so a tight gas limit can't skip it (nothing secret here: retry with more)
            require(gasleft() > (BALANCE_GAS * 64) / 63 + 10000, "not enough gas: send it again with more gas");
            (bool okToAfter, uint256 toAfter) = _balanceAt(token, to);
            if (okTo && okToAfter) {
                uint256 received = toAfter > toBefore ? toAfter - toBefore : 0;
                if (received < amount) emit PaidShort(id, to, received);
            }
        }
    }

    // A token call that works with tokens that return nothing (like USDT) and with ones that return a bool.
    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "token transfer failed");
    }
}
