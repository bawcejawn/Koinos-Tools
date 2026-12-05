// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Koinos Tools hash time lock for cross-chain swaps (koinos-tools-htlc/1), EVM side
/// @notice The other-chain half of a swap with Koinos (an "atomic swap"):
///  - The sender locks coins (the chain's own coin, or a token) for one receiver, with a hashlock: the SHA-256
///    of a 32-byte secret, and a deadline.
///  - Before the deadline, anyone who shows the secret (claim) sends the coins to the receiver, and the secret
///    becomes public. The other side uses the same secret to claim on Koinos.
///  - From the deadline on, anyone can send the coins back to the sender (refund). They can never go anywhere else.
///  - No owner, no fee, no upgrade. Tokens that keep a fee on transfers are refused.
/// Built on the ideas of Koinos Atomic Swaps by fbslo (github.com/fbslo/koinos-atomic-swaps, MIT).

interface IERC20 {
    function balanceOf(address owner) external view returns (uint256);
}

contract HtlcSwap {
    string public constant TEMPLATE = "koinos-tools-htlc/1";
    uint256 public constant MIN_LOCK = 1 hours;
    uint256 public constant MAX_LOCK = 30 days;

    uint8 internal constant LOCKED = 1;
    uint8 internal constant CLAIMED = 2;
    uint8 internal constant REFUNDED = 3;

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
    }

    uint256 public lockCount;
    mapping(uint256 => Lock) private locks;
    bool private busy;

    event Locked(uint256 indexed id, address indexed sender, address indexed receiver, address token, uint256 amount, bytes32 hashlock, uint64 deadline);
    event Claimed(uint256 indexed id, bytes32 secret);
    event Refunded(uint256 indexed id);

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
        require(receiver != address(0) && receiver != msg.sender && receiver != address(this), "bad receiver");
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
        locks[id] = Lock(msg.sender, receiver, token, amount, hashlock, deadline, uint64(block.timestamp), 0, LOCKED, bytes32(0));
        emit Locked(id, msg.sender, receiver, token, amount, hashlock, deadline);
    }

    /// @notice Anyone, before the deadline: show the secret; the receiver gets the coins.
    function claim(uint256 id, bytes32 secret) external once {
        Lock storage l = locks[id];
        require(l.state == LOCKED, "no open lock with that number");
        require(block.timestamp < l.deadline, "the deadline has passed: this lock can only be refunded now");
        require(sha256(abi.encodePacked(secret)) == l.hashlock, "wrong secret");
        l.state = CLAIMED;
        l.secret = secret;
        l.closedAt = uint64(block.timestamp);
        emit Claimed(id, secret);
        _pay(l.token, l.receiver, l.amount);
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
