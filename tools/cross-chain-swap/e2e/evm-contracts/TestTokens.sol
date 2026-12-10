// SPDX-License-Identifier: MIT
// TEST ONLY tokens for the cross-chain swap end-to-end test (never deployed anywhere real).
pragma solidity 0.8.28;

/// A plain ERC-20 that returns true (like USDC). Anyone can mint: test only.
contract TestToken {
    string public symbol;
    uint8 public decimals;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    constructor(string memory s, uint8 d) { symbol = s; decimals = d; }
    function mint(address to, uint256 v) external { balanceOf[to] += v; }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; return true; }
    function transfer(address to, uint256 v) external virtual returns (bool) { _move(msg.sender, to, v); return true; }
    function transferFrom(address f, address to, uint256 v) external virtual returns (bool) {
        require(allowance[f][msg.sender] >= v, "allowance");
        allowance[f][msg.sender] -= v;
        _move(f, to, v);
        return true;
    }
    function _move(address f, address to, uint256 v) internal virtual { require(balanceOf[f] >= v, "balance"); balanceOf[f] -= v; balanceOf[to] += v; }
}

/// Returns nothing from transfer and transferFrom, like USDT on Ethereum.
contract NoReturnToken {
    string public symbol = "USDT";
    uint8 public decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 v) external { balanceOf[to] += v; }
    function approve(address s, uint256 v) external { allowance[msg.sender][s] = v; }
    function transfer(address to, uint256 v) external { require(balanceOf[msg.sender] >= v); balanceOf[msg.sender] -= v; balanceOf[to] += v; }
    function transferFrom(address f, address to, uint256 v) external {
        require(allowance[f][msg.sender] >= v && balanceOf[f] >= v);
        allowance[f][msg.sender] -= v; balanceOf[f] -= v; balanceOf[to] += v;
    }
}

/// Keeps 1% of every transfer: must be refused.
contract FeeToken is TestToken {
    constructor() TestToken("FEE", 18) {}
    function _move(address f, address to, uint256 v) internal override {
        require(balanceOf[f] >= v, "balance");
        balanceOf[f] -= v;
        balanceOf[to] += v - v / 100;
    }
}

interface IHtlc {
    function claim(uint256 id, bytes32 secret) external;
    function refund(uint256 id) external;
}

/// A receiver that, when paid, tries to call back into the swap contract (claim again, or refund another lock).
contract ReenterReceiver {
    IHtlc public target;
    uint256 public otherId;
    bytes32 public secret;
    bool public tried;
    bool public reentered;
    function arm(IHtlc t, uint256 other, bytes32 s) external { target = t; otherId = other; secret = s; }
    receive() external payable {
        tried = true;
        try target.claim(otherId, secret) { reentered = true; } catch {}
        try target.refund(otherId) { reentered = true; } catch {}
    }
}

/// Like USDC: the issuer can freeze an address (it can't send or receive) and pause every transfer.
contract FreezableToken is TestToken {
    mapping(address => bool) public frozen;
    bool public paused;
    constructor() TestToken("USDC", 6) {}
    function freeze(address a, bool on) external { frozen[a] = on; }
    function pause(bool on) external { paused = on; }
    function _move(address f, address to, uint256 v) internal override {
        require(!paused, "Pausable: paused");
        require(!frozen[f] && !frozen[to] && !frozen[msg.sender], "Blacklistable: account is blacklisted");
        super._move(f, to, v);
    }
}

/// A receiver that burns all the gas it is given when paid (a griefer trying to leave a payment waiting).
contract GasBurner {
    uint256 public spins;
    receive() external payable { while (true) { spins += 1; } }
}

/// A token whose transfer spends `loops` rounds of gas first (type(uint256).max: all the gas it is given).
contract GreedyToken is TestToken {
    uint256 public spins;
    uint256 public loops;
    constructor() TestToken("GREEDY", 18) {}
    function setLoops(uint256 n) external { loops = n; }
    function transfer(address to, uint256 v) external override returns (bool) {
        for (uint256 i = 0; i < loops; i++) spins += 1;
        _move(msg.sender, to, v);
        return true;
    }
}

/// A token whose balanceOf can be switched to revert (a broken or upgraded proxy).
contract BrokenBalanceToken {
    mapping(address => uint256) private balances;
    mapping(address => mapping(address => uint256)) public allowance;
    bool public broken;
    function mint(address to, uint256 v) external { balances[to] += v; }
    function setBroken(bool on) external { broken = on; }
    function balanceOf(address a) external view returns (uint256) { require(!broken, "broken"); return balances[a]; }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; return true; }
    function transfer(address to, uint256 v) external returns (bool) { balances[msg.sender] -= v; balances[to] += v; return true; }
    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        allowance[f][msg.sender] -= v; balances[f] -= v; balances[to] += v; return true;
    }
}

/// A token whose transfer answers false (and moves nothing).
contract ReturnsFalseToken is TestToken {
    constructor() TestToken("NO", 18) {}
    function transfer(address, uint256) external pure override returns (bool) { return false; }
}

/// A token whose transfer, once switched on, reverts with a huge answer (250 KB), to run the caller out of gas.
contract LoudToken is TestToken {
    bool public loud;
    constructor() TestToken("LOUD", 18) {}
    function setLoud(bool on) external { loud = on; }
    function transfer(address to, uint256 v) external override returns (bool) {
        if (loud) { assembly { revert(0, 250000) } }
        _move(msg.sender, to, v);
        return true;
    }
}

/// A receiver that refuses coins with a huge answer (300 KB).
contract LoudReceiver {
    receive() external payable { assembly { revert(0, 300000) } }
}

/// A token whose balanceOf spends nearly all the gas it is given (the most a balance read can cost the claim).
contract SlowBalanceToken {
    mapping(address => uint256) private balances;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 v) external { balances[to] += v; }
    function balanceOf(address a) external view returns (uint256) {
        bytes32 x;
        uint256 start = gasleft();
        while (start - gasleft() < 46000) x = keccak256(abi.encode(x));
        return balances[a];
    }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; return true; }
    function transfer(address to, uint256 v) external returns (bool) { balances[msg.sender] -= v; balances[to] += v; return true; }
    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        allowance[f][msg.sender] -= v; balances[f] -= v; balances[to] += v; return true;
    }
}

/// A token that, on each transfer out of `victim`, calls back into it with `hook` (escrow reentrancy test).
contract ReenterToken is TestToken {
    address public victim;
    bytes public hook;
    bool public tried;
    bool public reentered;
    constructor() TestToken("RE", 18) {}
    function arm(address v, bytes calldata h) external { victim = v; hook = h; tried = false; reentered = false; }
    function transfer(address to, uint256 v) external override returns (bool) {
        _move(msg.sender, to, v);
        if (msg.sender == victim && hook.length > 0 && !tried) {
            tried = true;
            (bool ok, ) = victim.call(hook);
            reentered = ok;
        }
        return true;
    }
}

/// A token that, once `short` is on, moves 1 unit less out of the sender than asked (stETH-style share rounding).
contract ShortToken is TestToken {
    bool public short;
    constructor() TestToken("SHORT", 18) {}
    function setShort(bool on) external { short = on; }
    function transfer(address to, uint256 v) external override returns (bool) {
        _move(msg.sender, to, short ? v - 1 : v);
        return true;
    }
}

/// Moves the full amount until setTax turns a 1% burn on (AB-115): a lock is made with it, then its payout arrives short.
contract TaxLaterToken is TestToken {
    bool public tax;
    constructor() TestToken("LTAX", 18) {}
    function setTax(bool on) external { tax = on; }
    function _move(address f, address to, uint256 v) internal override {
        require(balanceOf[f] >= v, "balance");
        balanceOf[f] -= v;
        balanceOf[to] += tax ? v - v / 100 : v;
    }
}
