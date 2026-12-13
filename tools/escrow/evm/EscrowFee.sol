// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title A Few Pools escrow with a swap fee (afp-escrow-fee/3), for EVM chains (Base, Ethereum, ...)
/// @notice The EVM twin of the Koinos escrow (koinos-tools-escrow/1), with A Few Pools' fee:
///  - The maker puts tokens (or the chain's own coin) in and says what they want for them, who may take the deal
///    (one wallet, or anyone) and until when.
///  - The taker pays, and in that same transaction the maker gets the payment and the taker gets the maker's tokens.
///    Both happen or neither does: any payment that fails makes the whole take fail.
///  - The taker's transaction carries the fee, like on Koinos (Carl, 2026-12-06): at most 0.15% of what the taker
///    pays (paid on top) and at most 0.15% of what the taker gets (taken out of it), both to feeTo. The page sets
///    them (0.15% each, less when the $30 cap applies). The maker always gets exactly the price they asked.
///  - The maker can cancel until the deal is taken. From the deadline on, anyone can send the maker's tokens back to
///    the maker. No fee unless a deal is taken.
///  - feeTo is set once when the contract is put on a chain and can never change. There is no owner, no pause and no
///    upgrade: tokens only ever go to a deal's maker, its taker, or (the fee) feeTo.
///  - Tokens that keep a fee on transfers (they deliver less than sent) are refused.
/// Version 2 (audit 2026-12-08): only deal numbers 1..dealCount can be used (AB-101; pages still pin the address); on a take every
/// receiver must get exactly its amount (AB-105); the maker can send a cancelled deal to another wallet of theirs
/// (AB-106, e.g. when a token issuer froze the maker's address); amounts are capped so the fee math can't overflow
/// (AB-107). Version 3 (audit 2026-12-10, AB-124; AB-154 folded in before any deploy: take() names the maker, Cancelled names where the tokens went): take() names the deal's terms the taker reviewed (both tokens and
/// both amounts) and is refused unless they are the stored ones, so a node that lies about a deal can't make a taker
/// pay for a token they never saw (the Koinos escrow does the same since AB-114). Version 2 was never put on a chain.
/// Version 1 (afp-escrow-fee/1) stays live for its existing deals; its source is at Koinos Tools commit 40696fb.

interface IERC20 {
    function balanceOf(address owner) external view returns (uint256);
}

contract EscrowFee {
    string public constant TEMPLATE = "afp-escrow-fee/3";
    uint256 public constant FEE_BPS = 15; // each fee: at most 0.15% of its side
    uint256 public constant MAX_DAYS = 366;
    uint256 public constant MAX_AMOUNT = 2 ** 200; // far above any real amount; keeps amount + fee and the fee math in range
    // the fee wallet: set once by the constructor, never changed (a plain variable, not immutable, so the deployed code
    // is the same on every chain, and the page checks the code and this value separately)
    // slither-disable-next-line immutable-states
    address public feeTo;

    uint8 internal constant OPEN = 1;
    uint8 internal constant TAKEN = 2;
    uint8 internal constant CANCELLED = 3; // cancelled by the maker, or returned after the deadline

    struct Deal {
        address maker;
        address taker; // who may take it; address(0) = anyone. After a take: who took it.
        address sellToken; // what the maker put in; address(0) = the chain's own coin
        uint256 sellAmount;
        address wantToken; // what the maker wants; address(0) = the chain's own coin
        uint256 wantAmount;
        uint64 deadline; // unix seconds
        uint64 createdAt;
        uint64 closedAt;
        uint8 state;
        uint256 payFee; // taken deals: fee the taker paid on top of wantAmount
        uint256 getFee; // taken deals: fee taken out of sellAmount
    }

    uint256 public dealCount;
    mapping(uint256 => Deal) private deals;
    bool private busy;

    event Made(uint256 indexed id, address indexed maker, address indexed taker, address sellToken, uint256 sellAmount, address wantToken, uint256 wantAmount, uint64 deadline);
    event Taken(uint256 indexed id, address indexed taker, uint256 payFee, uint256 getFee);
    event Cancelled(uint256 indexed id, address indexed to); // where the maker's tokens went (AB-154)

    constructor(address feeWallet) {
        require(feeWallet != address(0), "a fee wallet is needed");
        feeTo = feeWallet;
    }

    modifier once() {
        require(!busy, "busy: try again");
        busy = true;
        _;
        busy = false;
    }

    function getDeal(uint256 id) external view returns (Deal memory) {
        return deals[_id(id)];
    }

    // Only deal numbers 1..dealCount are ever read or changed (audit AB-101): a hidden record above the count, written
    // by other creation code before this runtime code was put at the address, is never used. Such creation code could
    // also have written dealCount, so pages still pin the address or check the creation transaction.
    function _id(uint256 id) private view returns (uint256) {
        require(id != 0 && id <= dealCount, "no deal with that number");
        return id;
    }

    // At most 0.15% of `amount`, rounded down, with no multiplication that could overflow.
    function _maxFee(uint256 amount) private pure returns (uint256) {
        // split on purpose so amount * FEE_BPS can't overflow; the result is exact (floor of amount * 15 / 10000)
        // slither-disable-next-line divide-before-multiply
        return (amount / 10000) * FEE_BPS + ((amount % 10000) * FEE_BPS) / 10000;
    }

    /// @notice Put `sellAmount` of `sellToken` in (address(0): the chain's own coin, sent as the value) for
    /// `wantAmount` of `wantToken`. `taker`: the only wallet that may take it, or address(0) for anyone.
    function make(address sellToken, uint256 sellAmount, address wantToken, uint256 wantAmount, address taker, uint64 deadline) external payable once returns (uint256 id) {
        require(sellAmount > 0 && wantAmount > 0, "both amounts must be more than 0");
        require(sellAmount <= MAX_AMOUNT && wantAmount <= MAX_AMOUNT, "amount too large");
        require(sellToken != wantToken, "the two sides must be different tokens");
        require(taker != msg.sender && taker != address(this), "bad taker");
        require(deadline > block.timestamp, "the deadline must be in the future");
        require(deadline <= block.timestamp + MAX_DAYS * 1 days, "the deadline can be at most 366 days away");
        _checkToken(wantToken);
        _take(sellToken, sellAmount);
        id = ++dealCount;
        deals[id] = Deal(msg.sender, taker, sellToken, sellAmount, wantToken, wantAmount, deadline, uint64(block.timestamp), 0, OPEN, 0, 0);
        emit Made(id, msg.sender, taker, sellToken, sellAmount, wantToken, wantAmount, deadline);
    }

    /// @notice Take deal `id`: pay wantAmount + payFee, get sellAmount - getFee. The maker gets wantAmount, feeTo gets
    /// both fees. Each fee is at most 0.15% of its side. sellToken, sellAmount, wantToken and wantAmount are the terms
    /// the taker reviewed, with the maker (AB-154): the take is refused unless they are the deal's (audit AB-124).
    function take(uint256 id, address maker, address sellToken, uint256 sellAmount, address wantToken, uint256 wantAmount, uint256 payFee, uint256 getFee) external payable once {
        Deal storage d = deals[_id(id)];
        require(d.state == OPEN, "no open deal with that number");
        require(d.maker == maker && d.sellToken == sellToken && d.sellAmount == sellAmount && d.wantToken == wantToken && d.wantAmount == wantAmount,
            "the deal's terms are not the ones you reviewed: nothing was taken");
        require(block.timestamp < d.deadline, "the deadline has passed");
        require(msg.sender != d.maker, "the maker can't take their own deal");
        require(d.taker == address(0) || d.taker == msg.sender, "this deal is for another wallet");
        require(payFee <= _maxFee(d.wantAmount), "the fee can be at most 0.15% of each side");
        require(getFee <= _maxFee(d.sellAmount), "the fee can be at most 0.15% of each side");
        d.state = TAKEN;
        d.taker = msg.sender;
        d.closedAt = uint64(block.timestamp);
        d.payFee = payFee;
        d.getFee = getFee;
        emit Taken(id, msg.sender, payFee, getFee);
        _take(d.wantToken, d.wantAmount + payFee);
        _pay(d.wantToken, d.maker, d.wantAmount, false);
        _pay(d.wantToken, feeTo, payFee, false);
        _pay(d.sellToken, msg.sender, d.sellAmount - getFee, false);
        _pay(d.sellToken, feeTo, getFee, false);
    }

    /// @notice The maker, until the deal is taken: cancel it and get the tokens back.
    function cancel(uint256 id) external once {
        Deal storage d = deals[_id(id)];
        require(d.state == OPEN, "no open deal with that number");
        require(msg.sender == d.maker, "only the maker can cancel");
        _close(id, d, d.maker);
    }

    /// @notice The maker, until the deal is taken: cancel it and send the tokens to `to`, another wallet of theirs
    /// (for when the maker's own address can't receive the token any more, e.g. a frozen USDC address).
    function cancelTo(uint256 id, address to) external once {
        Deal storage d = deals[_id(id)];
        require(d.state == OPEN, "no open deal with that number");
        require(msg.sender == d.maker, "only the maker can cancel");
        require(to != address(0) && to != address(this), "bad receiver");
        _close(id, d, to);
    }

    /// @notice Anyone, from the deadline on: send an untaken deal's tokens back to its maker.
    function returnExpired(uint256 id) external once {
        Deal storage d = deals[_id(id)];
        require(d.state == OPEN, "no open deal with that number");
        require(block.timestamp >= d.deadline, "not yet: this opens at the deadline");
        _close(id, d, d.maker);
    }

    function _close(uint256 id, Deal storage d, address to) private {
        d.state = CANCELLED;
        d.closedAt = uint64(block.timestamp);
        emit Cancelled(id, to);
        _pay(d.sellToken, to, d.sellAmount, true);
    }

    function _checkToken(address token) private view {
        if (token != address(0)) require(token.code.length > 0 && token != address(this), "token must be a token contract");
    }

    // Brings `amount` in from the caller: the coin as the value, or a token with transferFrom (the caller approves
    // first). The balance decides: a token that delivers less (a fee on transfers) is refused.
    function _take(address token, uint256 amount) private {
        if (token == address(0)) {
            require(msg.value == amount, "send exactly the amount");
            return;
        }
        require(msg.value == 0, "send no coins with a token");
        _checkToken(token);
        uint256 before = IERC20(token).balanceOf(address(this));
        _call(token, abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amount)); // transferFrom
        require(IERC20(token).balanceOf(address(this)) - before == amount, "this token did not deliver the full amount (a fee on transfers?): it can't be used here");
    }

    // Pays `amount`. A take moves exactly the amount, and the receiver must get exactly the amount (a token that
    // taxes transfers out would short the taker or maker: refused), or the take fails as a whole. Giving a maker
    // their own tokens back (lenient) also accepts a token that moves or delivers slightly less (share rounding,
    // like stETH, or a tax), so a deposit can never be stuck by it; any rest stays in the contract and harms nobody.
    // Moving more, or nothing, still reverts.
    function _pay(address token, address to, uint256 amount, bool lenient) private {
        if (amount == 0) return;
        if (token == address(0)) {
            // `to` is always a deal's maker (or the wallet the maker named on cancelTo), its taker (msg.sender in
            // take) or feeTo
            // slither-disable-next-line arbitrary-send-eth
            (bool ok, ) = to.call{value: amount}("");
            require(ok, "sending the coins failed");
        } else {
            uint256 before = IERC20(token).balanceOf(address(this));
            uint256 toBefore = lenient ? 0 : IERC20(token).balanceOf(to);
            _call(token, abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
            uint256 moved = before - IERC20(token).balanceOf(address(this)); // reverts if the balance went up
            require(moved == amount || (lenient && moved > 0 && moved <= amount), "the token moved a different amount");
            // a take: the receiver must get exactly the amount (a lenient give-back never checks the receiver, so it
            // can't be stuck by it)
            if (!lenient) {
                require(IERC20(token).balanceOf(to) == toBefore + amount, "the receiver would not get the full amount (a tax on transfers?): this token can't be used here");
            }
        }
    }

    // A token call that works with tokens that return nothing (like USDT) and with ones that return a bool.
    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "token transfer failed");
    }
}
