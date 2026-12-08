// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title A Few Pools offer board (afp-board/1), for EVM chains (Base, Ethereum, ...)
/// @notice The EVM twin of A Few Pools' Koinos offer board: a public list of open offers.
///  - A lister posts a listing and pays the listing fee in the same call. The fee goes straight from the lister to
///    feeTo in feeToken (USDC on the chain): this contract never holds anyone's tokens.
///  - The fee is stackable (Carl, 2026-12-08): at least minFee ($1 in USDC), up to 1000 times it. A lister may pay
///    more to rank higher. The amount paid is kept on the listing; pages show the highest paid first, equal ones
///    oldest first.
///  - kind 1 points to an escrow deal (escrow contract + deal number); kind 2 holds a cross-chain offer's terms in
///    note; kind 3 is a FREE message that answers an open listing or message (refId). The contract does not judge any
///    of it: pages check every deal and link on chain before using it.
///  - A listing lasts 1 to 30 days. A lister may have at most 10 open listings (spam limit). Only the lister can
///    cancel; the fee is not returned.
///  - Paid listings (kinds 1 and 2) and messages are kept in separate lists: getListings reads only paid listings, and
///    getReplies reads the messages that answer one listing. Free messages can never push paid listings out of view.
///  - feeTo, feeToken and minFee are set once when the contract is put on a chain and can never change. No owner, no
///    pause, no upgrade.

contract OfferBoard {
    string public constant TEMPLATE = "afp-board/1";
    uint8 public constant ESCROW_DEAL = 1;
    uint8 public constant CROSS_CHAIN = 2;
    uint8 public constant MESSAGE = 3;
    uint256 public constant MAX_OPEN = 10;
    uint256 public constant MAX_DAYS = 30;
    uint256 public constant MAX_NOTE_BYTES = 1000;
    uint256 public constant MAX_FEE_TIMES = 1000; // the most a listing can pay, in minimums (a typo guard)
    uint256 public constant MAX_READ = 50;

    // set once by the constructor, never changed (plain variables, not immutable, so the deployed code is the same on
    // every chain, and the page checks the code and these values separately)
    // slither-disable-next-line immutable-states
    address public feeTo;
    // slither-disable-next-line immutable-states
    address public feeToken;
    // slither-disable-next-line immutable-states
    uint256 public minFee;

    struct Listing {
        uint256 id;
        address lister;
        uint8 kind;
        address refContract; // kind 1: the escrow contract
        uint256 refId; // kind 1: the deal number; kind 3: the listing or message it answers
        string note;
        uint64 created; // unix seconds
        uint64 expires; // unix seconds
        bool cancelled;
        uint256 paid; // the listing fee paid (feeToken's smallest units; 0 for a message)
    }

    uint256 public listingCount; // every id ever given out (listings and messages share the numbering)
    mapping(uint256 => Listing) private listings;
    uint256[] private paidIds; // kinds 1 and 2, oldest first
    mapping(uint256 => uint256[]) private repliesOf; // listing or message id -> the messages that answer it, oldest first
    // written through the storage reference _clean returns (Slither does not follow it)
    // slither-disable-next-line uninitialized-state
    mapping(address => uint256[]) private openOf; // may hold closed ids; cleaned on every post and cancel

    event Listed(uint256 indexed id, address indexed lister, uint8 indexed kind, address refContract, uint256 refId, uint64 expires, uint256 paid);
    event Cancelled(uint256 indexed id, address indexed lister);

    constructor(address feeWallet, address token, uint256 minimumFee) {
        require(feeWallet != address(0), "a fee wallet is needed");
        require(token.code.length > 0, "the fee token must be a token contract");
        require(minimumFee > 0 && minimumFee <= type(uint256).max / MAX_FEE_TIMES, "bad minimum fee");
        feeTo = feeWallet;
        feeToken = token;
        minFee = minimumFee;
    }

    function _isOpen(Listing storage l) private view returns (bool) {
        return l.id != 0 && !l.cancelled && block.timestamp < l.expires;
    }

    // the lister's ids that are still open, with closed ones dropped from storage
    function _clean(address lister) private returns (uint256[] storage ids) {
        ids = openOf[lister];
        uint256 i = 0;
        while (i < ids.length) {
            if (_isOpen(listings[ids[i]])) {
                i++;
            } else {
                ids[i] = ids[ids.length - 1];
                ids.pop();
            }
        }
    }

    /// @notice List for `days_` days (1 to 30). Pays `fee` (0 = minFee; at most 1000 x minFee) from the caller to
    /// feeTo in feeToken: approve this board for exactly that first. A message (kind 3) is free: fee must be 0.
    function post(uint8 kind, address refContract, uint256 refId, string calldata note, uint256 days_, uint256 fee) external returns (uint256 id) {
        uint256 noteBytes = bytes(note).length;
        require(noteBytes <= MAX_NOTE_BYTES, "note must be at most 1000 bytes");
        require(days_ >= 1 && days_ <= MAX_DAYS, "days must be 1 to 30");
        uint256 pay = 0;
        if (kind == ESCROW_DEAL) {
            require(refContract.code.length > 0 && refContract != address(this), "refContract must be the escrow contract");
            require(refId != 0, "refId must be the deal number");
        } else if (kind == CROSS_CHAIN) {
            require(refContract == address(0) && refId == 0, "a cross-chain offer has no refContract or refId");
            require(noteBytes > 0, "a cross-chain offer needs its terms in note");
        } else if (kind == MESSAGE) {
            require(refContract == address(0), "a message has no refContract");
            require(noteBytes > 0, "a message needs its text in note");
            require(_isOpen(listings[refId]), "a message must answer an open listing or message");
            require(fee == 0, "a message is free: fee must be 0");
        } else {
            revert("kind must be 1 (escrow deal), 2 (cross-chain offer) or 3 (message)");
        }
        if (kind != MESSAGE) {
            pay = fee == 0 ? minFee : fee;
            require(pay >= minFee, "fee must be at least the listing fee");
            require(pay <= minFee * MAX_FEE_TIMES, "fee must be at most 1000 times the listing fee");
        }

        uint256[] storage mine = _clean(msg.sender);
        require(mine.length < MAX_OPEN, "at most 10 open listings per wallet: cancel one first");
        if (kind == ESCROW_DEAL) {
            for (uint256 i = 0; i < mine.length; i++) {
                Listing storage o = listings[mine[i]];
                require(!(o.kind == ESCROW_DEAL && o.refId == refId && o.refContract == refContract), "this deal is already listed");
            }
        }

        id = ++listingCount;
        uint64 expires = uint64(block.timestamp + days_ * 1 days);
        listings[id] = Listing(id, msg.sender, kind, refContract, refId, note, uint64(block.timestamp), expires, false, pay);
        mine.push(id);
        if (kind == MESSAGE) repliesOf[refId].push(id);
        else paidIds.push(id);
        emit Listed(id, msg.sender, kind, refContract, refId, expires, pay);

        // the fee, last; feeToken is fixed at deploy (USDC), and the listing is already stored
        if (pay > 0) _call(feeToken, abi.encodeWithSelector(0x23b872dd, msg.sender, feeTo, pay)); // transferFrom
    }

    /// @notice The lister takes a listing down (the fee is not returned).
    function cancel(uint256 id) external {
        Listing storage l = listings[id];
        require(l.id != 0, "no listing with that number");
        require(!l.cancelled, "already cancelled");
        require(l.lister == msg.sender, "only the lister can cancel");
        l.cancelled = true;
        _clean(msg.sender);
        emit Cancelled(id, msg.sender);
    }

    /// @notice One listing (id 0 in the answer = no such listing).
    function getListing(uint256 id) external view returns (Listing memory) {
        return listings[id];
    }

    /// @notice How many paid listings (kinds 1 and 2) were ever posted.
    function paidCount() external view returns (uint256) {
        return paidIds.length;
    }

    /// @notice Up to 50 paid listings (kinds 1 and 2), newest first, skipping the `skip` newest. Includes cancelled
    /// and expired ones: pages show only open ones. Messages are not in this list (see getReplies).
    function getListings(uint256 skip, uint256 limit) external view returns (Listing[] memory out) {
        out = _page(paidIds, skip, limit);
    }

    /// @notice Up to 50 messages that answer listing or message `id`, newest first, skipping the `skip` newest.
    function getReplies(uint256 id, uint256 skip, uint256 limit) external view returns (Listing[] memory out) {
        out = _page(repliesOf[id], skip, limit);
    }

    function _page(uint256[] storage ids, uint256 skip, uint256 limit) private view returns (Listing[] memory out) {
        require(limit <= MAX_READ, "at most 50 at a time");
        uint256 left = ids.length > skip ? ids.length - skip : 0;
        uint256 n = left < limit ? left : limit;
        out = new Listing[](n);
        for (uint256 i = 0; i < n; i++) out[i] = listings[ids[left - 1 - i]];
    }

    /// @notice A wallet's open listings.
    function getOpenByLister(address lister) external view returns (Listing[] memory out) {
        uint256[] storage ids = openOf[lister];
        uint256 n = 0;
        for (uint256 i = 0; i < ids.length; i++) if (_isOpen(listings[ids[i]])) n++;
        out = new Listing[](n);
        uint256 k = 0;
        for (uint256 i = 0; i < ids.length; i++) if (_isOpen(listings[ids[i]])) out[k++] = listings[ids[i]];
    }

    // A token call that works with tokens that return nothing (like USDT) and with ones that return a bool.
    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "listing fee payment failed");
    }
}
