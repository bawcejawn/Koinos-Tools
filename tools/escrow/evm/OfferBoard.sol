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
///  - A listing lasts 1 to 30 days. A wallet may have at most 10 open entries, listings and messages together (spam
///    limit), and may list one escrow deal only once at a time (other wallets can list it too: pages show only the
///    maker's). Only the lister can cancel; the fee is not returned.
///  - Only OPEN entries are kept in the lists pages read (audit 2026-12-08, AB-103/AB-104): open paid listings
///    (kinds 1 and 2, getOpenListings) and, per listing, its open messages (getOpenReplies). A cancelled entry leaves
///    its list at once; an expired one leaves when its lister next posts or cancels, when anyone calls prune, or when a
///    post sweeps past it (every post checks 3 paid listings; every message also checks 3 earlier messages on the same
///    listing). So cancelled or expired spam can never push open listings out of the page's view, and free
///    messages never mix with paid listings. A wallet may have at most 3 open messages on one listing.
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
    uint256 public constant MAX_MESSAGES_PER_LISTING = 3; // open messages one wallet may have on one listing
    uint256 private constant SWEEP = 3; // open-list entries a post checks for expiry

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
    uint256[] private openPaid; // OPEN kinds 1 and 2, in no particular order (pages rank them)
    mapping(uint256 => uint256[]) private openRepliesOf; // listing or message id -> its OPEN messages, in no order
    mapping(uint256 => uint256) private openPos; // id -> its place in its open list + 1 (0 = not in one)
    uint256 private sweepAt; // where the next post's expiry sweep of openPaid starts
    // written through the storage reference _clean returns (Slither does not follow it)
    // slither-disable-next-line uninitialized-state
    mapping(address => uint256[]) private openOf; // may hold closed ids; cleaned on every post and cancel
    mapping(uint256 => uint256) private replySweepAt; // listing or message id -> where its next message sweep starts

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

    // the open list an entry belongs in
    function _listOf(Listing storage l) private view returns (uint256[] storage) {
        return l.kind == MESSAGE ? openRepliesOf[l.refId] : openPaid;
    }

    // takes a closed entry out of its open list (swap with the last, then pop); nothing if it is not in one
    function _drop(uint256 id) private {
        uint256 pos = openPos[id];
        if (pos == 0) return;
        uint256[] storage list = _listOf(listings[id]);
        uint256 last = list[list.length - 1];
        list[pos - 1] = last;
        openPos[last] = pos;
        list.pop();
        delete openPos[id];
    }

    // the lister's ids that are still open, with closed ones dropped from storage (and from the open lists)
    function _clean(address lister) private returns (uint256[] storage ids) {
        ids = openOf[lister];
        uint256 i = 0;
        while (i < ids.length) {
            if (_isOpen(listings[ids[i]])) {
                i++;
            } else {
                _drop(ids[i]);
                ids[i] = ids[ids.length - 1];
                ids.pop();
            }
        }
    }

    // checks up to SWEEP entries of openPaid for expiry, so expired listings of wallets that never come back still leave
    function _sweep() private {
        uint256 i = sweepAt;
        for (uint256 k = 0; k < SWEEP && openPaid.length > 0; k++) {
            if (i >= openPaid.length) i = 0;
            uint256 id = openPaid[i];
            if (_isOpen(listings[id])) i++;
            else _drop(id); // the last entry moved to i: check it next
        }
        sweepAt = i;
    }

    // the same for the message list of `ref`: each new message checks SWEEP of its earlier ones, so expired messages
    // from wallets that never come back still leave (free messages can't pile up on a listing)
    function _sweepReplies(uint256 ref) private {
        uint256[] storage list = openRepliesOf[ref];
        uint256 i = replySweepAt[ref];
        for (uint256 k = 0; k < SWEEP && list.length > 0; k++) {
            if (i >= list.length) i = 0;
            uint256 id = list[i];
            if (_isOpen(listings[id])) i++;
            else _drop(id);
        }
        replySweepAt[ref] = i;
    }

    /// @notice Anyone: take closed (cancelled or expired) entries out of the open lists. Open ones are left alone.
    function prune(uint256[] calldata ids) external {
        require(ids.length <= MAX_READ, "at most 50 at a time");
        for (uint256 i = 0; i < ids.length; i++) if (!_isOpen(listings[ids[i]])) _drop(ids[i]);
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

        _sweep();
        if (kind == MESSAGE) _sweepReplies(refId);
        _checkMine(kind, refContract, refId);

        id = ++listingCount;
        uint64 expires = uint64(block.timestamp + days_ * 1 days);
        listings[id] = Listing(id, msg.sender, kind, refContract, refId, note, uint64(block.timestamp), expires, false, pay);
        _open(id);
        emit Listed(id, msg.sender, kind, refContract, refId, expires, pay);

        // the fee, last; feeToken is fixed at deploy (USDC), and the listing is already stored
        if (pay > 0) _call(feeToken, abi.encodeWithSelector(0x23b872dd, msg.sender, feeTo, pay)); // transferFrom
    }

    // the caller's open entries: at most 10 (listings and messages), each escrow deal once, at most 3 messages on one listing
    function _checkMine(uint8 kind, address refContract, uint256 refId) private {
        uint256[] storage mine = _clean(msg.sender);
        require(mine.length < MAX_OPEN, "at most 10 open listings per wallet: cancel one first");
        uint256 onThis = 0;
        for (uint256 i = 0; i < mine.length; i++) {
            Listing storage o = listings[mine[i]];
            require(!(kind == ESCROW_DEAL && o.kind == ESCROW_DEAL && o.refId == refId && o.refContract == refContract), "this deal is already listed");
            if (kind == MESSAGE && o.kind == MESSAGE && o.refId == refId) onThis++;
        }
        require(onThis < MAX_MESSAGES_PER_LISTING, "at most 3 open messages per wallet on one listing");
    }

    // a new entry: into the lister's open ids and its open list
    function _open(uint256 id) private {
        openOf[msg.sender].push(id);
        uint256[] storage list = _listOf(listings[id]);
        list.push(id);
        openPos[id] = list.length;
    }

    /// @notice The lister takes a listing down (the fee is not returned).
    function cancel(uint256 id) external {
        Listing storage l = listings[id];
        require(l.id != 0, "no listing with that number");
        require(!l.cancelled, "already cancelled");
        require(l.lister == msg.sender, "only the lister can cancel");
        l.cancelled = true;
        _drop(id);
        _clean(msg.sender);
        emit Cancelled(id, msg.sender);
    }

    /// @notice One listing (id 0 in the answer = no such listing).
    function getListing(uint256 id) external view returns (Listing memory) {
        return listings[id];
    }

    /// @notice How many entries the open paid list holds now (open listings, plus expired ones not swept out yet).
    function openCount() external view returns (uint256) {
        return openPaid.length;
    }

    /// @notice Up to 50 entries of the open paid list (kinds 1 and 2), from place `skip`, in no particular order (pages
    /// rank them). An entry may have expired since it was last swept: pages check `expires`. No messages here.
    function getOpenListings(uint256 skip, uint256 limit) external view returns (Listing[] memory out) {
        out = _page(openPaid, skip, limit);
    }

    /// @notice How many entries the open message list of listing (or message) `id` holds now.
    function openReplyCount(uint256 id) external view returns (uint256) {
        return openRepliesOf[id].length;
    }

    /// @notice Up to 50 open messages that answer listing (or message) `id`, from place `skip`, in no particular order.
    function getOpenReplies(uint256 id, uint256 skip, uint256 limit) external view returns (Listing[] memory out) {
        out = _page(openRepliesOf[id], skip, limit);
    }

    function _page(uint256[] storage ids, uint256 skip, uint256 limit) private view returns (Listing[] memory out) {
        require(limit <= MAX_READ, "at most 50 at a time");
        uint256 left = ids.length > skip ? ids.length - skip : 0;
        uint256 n = left < limit ? left : limit;
        out = new Listing[](n);
        for (uint256 i = 0; i < n; i++) out[i] = listings[ids[skip + i]];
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
