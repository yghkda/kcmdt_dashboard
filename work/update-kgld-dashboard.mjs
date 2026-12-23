import fs from "node:fs/promises";
import path from "node:path";

const DASHBOARD_PATH = path.resolve("outputs/kgld-dashboard/dashboard-data.js");
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const TOKEN_ADDRESS = "0xD1479fD673D9767E6c6E46eF6Bc640ff1F6Eb9CE";
const ISSUE_ADDRESS = "0xd5A62Dd28BF16229b4Dd9687DECC233548B9AA95";
const REDEEM_ADDRESS = "0xe257fe24611CfabCa4a48869C1222D1cC2602E70";
const DECIMALS = 18n;
const SCALE = 10n ** DECIMALS;
const ERC20_TOTAL_SUPPLY = "0x18160ddd";
const ERC20_BALANCE_OF = "0x70a08231";
const TRANSFER_PAGE_SIZE = "0x3e8";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const APPROX_24H_BLOCKS = 8_000;
const LOG_CHUNK_SIZE = 2_000;
const RPC_MAX_ATTEMPTS = 5;

class RpcError extends Error {
  constructor(message, { method, status, detail } = {}) {
    super(message);
    this.name = "RpcError";
    this.method = method;
    this.status = status;
    this.detail = detail;
  }
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function getRpcUrl() {
  if (process.env.ALCHEMY_ETH_MAINNET_URL) {
    return process.env.ALCHEMY_ETH_MAINNET_URL;
  }
  const apiKey = process.env.ALCHEMY_API_KEY;
  if (apiKey) {
    return `https://eth-mainnet.g.alchemy.com/v2/${apiKey}`;
  }
  throw new Error("Set ALCHEMY_ETH_MAINNET_URL or ALCHEMY_API_KEY.");
}

async function rpc(method, params) {
  let lastError;
  for (let attempt = 1; attempt <= RPC_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(getRpcUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new RpcError(`RPC ${method} failed with HTTP ${response.status}: ${detail}`, {
          method,
          status: response.status,
          detail
        });
      }
      const payload = await response.json();
      if (payload.error) {
        throw new RpcError(`RPC ${method} error: ${payload.error.message}`, {
          method,
          status: payload.error.code,
          detail: payload.error.message
        });
      }
      return payload.result;
    } catch (error) {
      lastError = error;
      if (!isRetryableRpcError(error) || attempt === RPC_MAX_ATTEMPTS) break;
      const delayMs = Math.min(30_000, 1_500 * 2 ** (attempt - 1));
      console.warn(`[rpc] ${method} retry ${attempt}/${RPC_MAX_ATTEMPTS} after ${delayMs}ms: ${error.message}`);
      await sleep(delayMs);
    }
  }
  throw lastError;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableRpcError(error) {
  const status = Number(error?.status);
  const message = String(error?.message || "");
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || /rate-limited|timeout|temporarily/i.test(message);
}

function isRateLimitError(error) {
  return Number(error?.status) === 429 || /rate-limited|HTTP 429/i.test(String(error?.message || ""));
}

function hexToBigInt(value) {
  return BigInt(value);
}

function formatToken(value, fractionDigits = 8) {
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const whole = abs / SCALE;
  const fraction = abs % SCALE;
  if (fractionDigits === 0) {
    return `${sign}${whole.toString()}`;
  }
  const rawFraction = fraction.toString().padStart(Number(DECIMALS), "0").slice(0, fractionDigits);
  const trimmed = rawFraction.replace(/0+$/, "");
  return trimmed ? `${sign}${whole.toString()}.${trimmed}` : `${sign}${whole.toString()}`;
}

function toNumberToken(value, fractionDigits = 8) {
  return Number(formatToken(value, fractionDigits));
}

function formatPercent(part, total) {
  if (total === 0n) {
    return 0;
  }
  return Number(((part * 10000n) / total).toString()) / 100;
}

function encodeAddressCall(selector, address) {
  return `${selector}${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
}

function asKstString(date) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(date).reduce((acc, part) => {
    if (part.type !== "literal") {
      acc[part.type] = part.value;
    }
    return acc;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} KST`;
}

async function getBlockByNumber(blockNumber) {
  return rpc("eth_getBlockByNumber", [`0x${blockNumber.toString(16)}`, false]);
}

async function findStartBlock(latestBlockNumber, cutoffTimestamp) {
  let low = 0;
  let high = latestBlockNumber;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const block = await getBlockByNumber(mid);
    const blockTimestamp = Number(hexToBigInt(block.timestamp));
    if (blockTimestamp < cutoffTimestamp) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

function parseTransferAmount(transfer) {
  if (transfer.rawContract?.value) {
    return BigInt(transfer.rawContract.value);
  }
  if (transfer.value !== undefined && transfer.value !== null) {
    const normalized = String(transfer.value);
    const [wholePart, fractionPart = ""] = normalized.split(".");
    const whole = BigInt(wholePart || "0") * SCALE;
    const fraction = BigInt((fractionPart + "0".repeat(Number(DECIMALS))).slice(0, Number(DECIMALS)) || "0");
    return whole + fraction;
  }
  return 0n;
}

function addressFromTopic(topic) {
  return `0x${String(topic || "").slice(-40)}`.toLowerCase();
}

async function getLogsTransfers(fromBlock, toBlock) {
  const logs = [];
  for (let start = fromBlock; start <= toBlock; start += LOG_CHUNK_SIZE) {
    const end = Math.min(toBlock, start + LOG_CHUNK_SIZE - 1);
    const chunk = await rpc("eth_getLogs", [{
      fromBlock: `0x${start.toString(16)}`,
      toBlock: `0x${end.toString(16)}`,
      address: TOKEN_ADDRESS,
      topics: [TRANSFER_TOPIC]
    }]);
    logs.push(...chunk);
  }

  const blockTimestamps = new Map();
  const transfers = [];
  for (const log of logs) {
    const blockNumber = Number(hexToBigInt(log.blockNumber));
    if (!blockTimestamps.has(blockNumber)) {
      const block = await getBlockByNumber(blockNumber);
      blockTimestamps.set(blockNumber, Number(hexToBigInt(block.timestamp)));
    }
    const timestamp = blockTimestamps.get(blockNumber);
    transfers.push({
      from: addressFromTopic(log.topics?.[1]),
      to: addressFromTopic(log.topics?.[2]),
      hash: log.transactionHash,
      rawContract: { value: log.data },
      metadata: { blockTimestamp: new Date(timestamp * 1000).toISOString() },
      blockNum: log.blockNumber
    });
  }
  return transfers;
}

async function getAssetTransfers(fromBlock, toBlock) {
  const transfers = [];
  let pageKey;

  try {
    while (true) {
      const result = await rpc("alchemy_getAssetTransfers", [
        {
          fromBlock: `0x${fromBlock.toString(16)}`,
          toBlock: `0x${toBlock.toString(16)}`,
          category: ["erc20"],
          contractAddresses: [TOKEN_ADDRESS],
          withMetadata: true,
          excludeZeroValue: false,
          maxCount: TRANSFER_PAGE_SIZE,
          order: "desc",
          ...(pageKey ? { pageKey } : {})
        }
      ]);

      transfers.push(...(result.transfers || []));
      if (!result.pageKey) {
        break;
      }
      pageKey = result.pageKey;
    }
    return { transfers, source: "alchemy_getAssetTransfers", degraded: false, error: "" };
  } catch (error) {
    console.warn(`[transfers] alchemy_getAssetTransfers failed, falling back to eth_getLogs: ${error.message}`);
    try {
      const logTransfers = await getLogsTransfers(fromBlock, toBlock);
      return {
        transfers: logTransfers,
        source: "eth_getLogs",
        degraded: isRateLimitError(error),
        error: `alchemy_getAssetTransfers failed: ${error.message}`
      };
    } catch (fallbackError) {
      console.warn(`[transfers] eth_getLogs fallback failed: ${fallbackError.message}`);
      return {
        transfers: [],
        source: "unavailable",
        degraded: true,
        error: `Transfer lookup unavailable. primary=${error.message}; fallback=${fallbackError.message}`
      };
    }
  }
}

// Standard signatures are scanned conservatively until the deployed ABI is available.
const SECURITY_TOPICS = {
  paused: "0x62e78cea01bee320cd4e420270b5ea74000d11b0c9f74754ebdbfc544b05a258",
  unpaused: "0x5db9ee0a495bf2e6ff9c91a7834c1ba4fdd244a5e8aa4e537bd38aeae4b073aa",
  upgraded: "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b",
  roleGranted: "0x2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d",
  roleRevoked: "0xf6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b",
  adminChanged: "0x7e644d79422f17c01e4894b5f4f588d331ebfa28653d42ae832dc59e38c9798f",
  ownershipTransferred: "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0"
};
const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

async function readSecurityData(fromBlock, toBlock, cutoffTimestamp, latestHex) {
  const [pauseResult, proxyResult, logsResult] = await Promise.allSettled([
    rpc("eth_call", [{ to: TOKEN_ADDRESS, data: "0x5c975abb" }, latestHex]),
    rpc("eth_getStorageAt", [TOKEN_ADDRESS, IMPLEMENTATION_SLOT, latestHex]),
    (async () => {
      const logs = [];
      for (let start = fromBlock; start <= toBlock; start += LOG_CHUNK_SIZE) {
        const end = Math.min(toBlock, start + LOG_CHUNK_SIZE - 1);
        const chunk = await rpc("eth_getLogs", [{
          fromBlock: `0x${start.toString(16)}`,
          toBlock: `0x${end.toString(16)}`,
          address: TOKEN_ADDRESS,
          topics: [Object.values(SECURITY_TOPICS)]
        }]);
        if (!Array.isArray(chunk)) throw new Error("Invalid security log response");
        logs.push(...chunk);
      }
      const counts = Object.fromEntries(Object.keys(SECURITY_TOPICS).map((key) => [key, 0]));
      const seen = new Set();
      for (const log of logs) {
        const id = `${log.transactionHash}:${log.logIndex}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const block = await getBlockByNumber(Number(hexToBigInt(log.blockNumber)));
        if (Number(hexToBigInt(block.timestamp)) < cutoffTimestamp) continue;
        const event = Object.keys(SECURITY_TOPICS).find((key) => SECURITY_TOPICS[key] === log.topics[0]);
        if (event) counts[event]++;
      }
      return counts;
    })()
  ]);
  const paused = pauseResult.status === "fulfilled" && /^0x0{63}[01]$/.test(pauseResult.value)
    ? BigInt(pauseResult.value) === 1n : null;
  const implementationSlotPresent = proxyResult.status === "fulfilled" && /^0x[0-9a-f]{64}$/i.test(proxyResult.value)
    ? BigInt(proxyResult.value) !== 0n : null;
  return { paused, implementationSlotPresent, standardEventCounts: logsResult.status === "fulfilled" ? logsResult.value : null };
}

async function readChainData() {
  const latestHex = await rpc("eth_blockNumber", []);
  const latestBlock = Number(hexToBigInt(latestHex));
  const [totalSupplyHex, issueBalanceHex, redeemBalanceHex] = await Promise.all([
    rpc("eth_call", [{ to: TOKEN_ADDRESS, data: ERC20_TOTAL_SUPPLY }, latestHex]),
    rpc("eth_call", [{ to: TOKEN_ADDRESS, data: encodeAddressCall(ERC20_BALANCE_OF, ISSUE_ADDRESS) }, latestHex]),
    rpc("eth_call", [{ to: TOKEN_ADDRESS, data: encodeAddressCall(ERC20_BALANCE_OF, REDEEM_ADDRESS) }, latestHex])
  ]);
  const latestBlockData = await getBlockByNumber(latestBlock);
  const latestTimestamp = Number(hexToBigInt(latestBlockData.timestamp));
  const cutoffTimestamp = latestTimestamp - 24 * 60 * 60;
  const startBlock = Math.max(0, latestBlock - APPROX_24H_BLOCKS);
  const transferLookup = await getAssetTransfers(startBlock, latestBlock);
  const firstBlock = await getBlockByNumber(startBlock);
  const coversPeriod = Number(hexToBigInt(firstBlock.timestamp)) <= cutoffTimestamp;
  const security = await readSecurityData(startBlock, latestBlock, cutoffTimestamp, latestHex);
  if (!coversPeriod) security.standardEventCounts = null;
  const transferVerified = transferLookup.source !== "unavailable" && coversPeriod
    && transferLookup.transfers.every((transfer) => {
      const timestamp = Date.parse(transfer.metadata?.blockTimestamp);
      return Number.isFinite(timestamp) && transfer.rawContract?.value != null;
    });
  const transfers = transferLookup.transfers
    .filter((transfer) => {
      if (!transfer.metadata?.blockTimestamp) return true;
      return Math.floor(new Date(transfer.metadata.blockTimestamp).getTime() / 1000) >= cutoffTimestamp;
    });

  const totalSupply = hexToBigInt(totalSupplyHex);
  const issueBalance = hexToBigInt(issueBalanceHex);
  const redeemBalance = hexToBigInt(redeemBalanceHex);
  if (ISSUE_ADDRESS.toLowerCase() === REDEEM_ADDRESS.toLowerCase() || issueBalance + redeemBalance > totalSupply) {
    throw new Error("Asset allocation reconciliation failed");
  }
  const circulatingBalance = totalSupply - issueBalance - redeemBalance;

  const transactions = [];
  let minted = 0n;
  let burned = 0n;
  let volume = 0n;
  let issueInbound = 0n;
  let issueOutbound = 0n;
  let redeemInbound = 0n;
  let redeemOutbound = 0n;

  for (const transfer of transfers) {
    const from = String(transfer.from || ZERO_ADDRESS).toLowerCase();
    const to = String(transfer.to || ZERO_ADDRESS).toLowerCase();
    const amount = parseTransferAmount(transfer);
    const timestamp = transfer.metadata?.blockTimestamp
      ? Math.floor(new Date(transfer.metadata.blockTimestamp).getTime() / 1000)
      : latestTimestamp;

    volume += amount;
    if (from === ZERO_ADDRESS) minted += amount;
    if (to === ZERO_ADDRESS) burned += amount;
    if (to === ISSUE_ADDRESS.toLowerCase()) issueInbound += amount;
    if (from === ISSUE_ADDRESS.toLowerCase()) issueOutbound += amount;
    if (to === REDEEM_ADDRESS.toLowerCase()) redeemInbound += amount;
    if (from === REDEEM_ADDRESS.toLowerCase()) redeemOutbound += amount;

    transactions.push({
      time: asKstString(new Date(timestamp * 1000)),
      type: from === ZERO_ADDRESS ? "mint" : to === ZERO_ADDRESS ? "burn" : to === ISSUE_ADDRESS.toLowerCase() ? "issue_in" : from === ISSUE_ADDRESS.toLowerCase() ? "issue_out" : to === REDEEM_ADDRESS.toLowerCase() ? "redeem_in" : from === REDEEM_ADDRESS.toLowerCase() ? "redeem_out" : "transfer",
      from,
      to,
      amount: formatToken(amount),
      hash: transfer.hash
    });
  }

  transactions.sort((a, b) => (a.time < b.time ? 1 : -1));

  return {
    latestBlock,
    blockTime: new Date(latestTimestamp * 1000).toISOString(),
    periodStart: new Date(cutoffTimestamp * 1000).toISOString(),
    transferVerified,
    security,
    updatedAt: asKstString(new Date()),
    totalSupply,
    issueBalance,
    redeemBalance,
    circulatingBalance,
    transferCount: transfers.length,
    minted,
    burned,
    volume,
    issueInbound,
    issueOutbound,
    redeemInbound,
    redeemOutbound,
    transactions: transactions.slice(0, 10),
    transferLookup: {
      source: transferLookup.source,
      degraded: transferLookup.degraded,
      error: transferLookup.error,
      fromBlock: startBlock,
      toBlock: latestBlock
    }
  };
}

function buildStatus(data) {
  const facts = data.transferLookup?.degraded
    ? ["최근 24시간 KGLD Transfer 및 발행·소각 미확정"]
    : [
      `최근 24시간 KGLD Transfer ${data.transferCount}건`,
      `발행 ${formatToken(data.minted)} KGLD, 소각 ${formatToken(data.burned)} KGLD`
    ];
  const inferences = [];
  let status = "정상";
  let statusLevel = "normal";

  if (data.transferLookup?.degraded) {
    facts.push(`Transfer 이벤트 조회 제한 발생 (${data.transferLookup.source})`);
    status = "데이터 제한";
    statusLevel = "watch";
    inferences.push("공급량과 Issue/Redeem 잔액은 최신 RPC로 갱신했지만, 최근 24시간 Transfer 활동은 Alchemy rate limit 때문에 보수적으로 미확정 처리합니다.");
  } else if (data.transferCount === 0) {
    facts.push("Issue 및 Redeem 관련 신규 이동 없음");
  } else {
    facts.push(`Issue 유입 ${formatToken(data.issueInbound)} / 유출 ${formatToken(data.issueOutbound)} KGLD`);
    facts.push(`Redeem 유입 ${formatToken(data.redeemInbound)} / 유출 ${formatToken(data.redeemOutbound)} KGLD`);
  }

  const issueShare = formatPercent(data.issueBalance, data.totalSupply);
  if (issueShare >= 50 && !data.transferLookup?.degraded) {
    status = "집중 관찰";
    statusLevel = "watch";
    inferences.push("Issue 컨트랙트가 발행 자산의 과반을 보관 중이므로 운영 배포 흐름의 집중도가 높습니다.");
  } else if (issueShare >= 50) {
    inferences.push("Issue 컨트랙트가 발행 자산의 과반을 보관 중이므로 운영 배포 흐름의 집중도는 계속 관찰합니다.");
  } else {
    inferences.push("Issue 잔액은 발행 자산 보관 및 배포 대기 물량을 포함할 수 있습니다.");
  }

  if (data.minted > 0n || data.burned > 0n) {
    status = "공급 변동";
    statusLevel = "watch";
    inferences.push("최근 24시간 공급량 변동이 발생했으므로 발행·소각 트랜잭션과 운영 사유를 대조해야 합니다.");
  }

  return {
    status,
    statusLevel,
    statusMessage: `관찰 사실: ${facts.join(". ")}. 추정: ${inferences.join(" ")}`
  };
}

function buildDashboardData(data) {
  const { status, statusLevel, statusMessage } = buildStatus(data);
  const issuePct = formatPercent(data.issueBalance, data.totalSupply);
  const redeemPct = formatPercent(data.redeemBalance, data.totalSupply);
  const circulatingPct = formatPercent(data.circulatingBalance, data.totalSupply);
  const zeroChange = "0";
  const transferLookupDegraded = Boolean(data.transferLookup?.degraded);

  return {
    updatedAt: data.updatedAt,
    period: "최근 24시간",
    network: "Ethereum Mainnet",
    latestBlock: data.latestBlock,
    allocation: {
      verified: true,
      total: formatToken(data.totalSupply, 18),
      issue: formatToken(data.issueBalance, 18),
      redeem: formatToken(data.redeemBalance, 18),
      unclassified: formatToken(data.circulatingBalance, 18)
    },
    monitor: {
      blockTime: data.blockTime,
      periodStart: data.periodStart,
      transferVerified: data.transferVerified,
      transferSource: data.transferLookup.source,
      minted: data.transferVerified ? formatToken(data.minted, 18) : null,
      burned: data.transferVerified ? formatToken(data.burned, 18) : null,
      transferCount: data.transferVerified ? data.transferCount : null,
      security: data.security
    },
    status,
    statusLevel,
    statusMessage,
    contracts: {
      token: TOKEN_ADDRESS,
      issue: ISSUE_ADDRESS,
      redeem: REDEEM_ADDRESS
    },
    kpis: [
      { label: "총공급량", value: formatToken(data.totalSupply), unit: "KGLD", change: zeroChange, tone: "neutral" },
      { label: "24시간 전송", value: transferLookupDegraded ? "확인 제한" : String(data.transferCount), unit: transferLookupDegraded ? "" : "건", change: zeroChange, tone: transferLookupDegraded || data.transferCount > 0 ? "watch" : "neutral" },
      { label: "24시간 거래량", value: transferLookupDegraded ? "확인 제한" : formatToken(data.volume), unit: transferLookupDegraded ? "" : "KGLD", change: zeroChange, tone: transferLookupDegraded || data.volume > 0n ? "watch" : "neutral" },
      { label: "발행", value: formatToken(data.minted), unit: "KGLD", change: zeroChange, tone: data.minted > 0n ? "watch" : "neutral" },
      { label: "소각", value: formatToken(data.burned), unit: "KGLD", change: zeroChange, tone: data.burned > 0n ? "watch" : "neutral" },
      { label: "Issue 보관 비중", value: issuePct.toFixed(2), unit: "%", change: zeroChange, tone: issuePct >= 50 ? "watch" : "neutral" }
    ],
    balances: {
      issue: { value: toNumberToken(data.issueBalance), percentage: issuePct, change: 0 },
      redeem: { value: toNumberToken(data.redeemBalance), percentage: redeemPct, change: 0 },
      circulating: { value: toNumberToken(data.circulatingBalance), percentage: circulatingPct, change: 0 }
    },
    activity: {
      issue: {
        inbound: toNumberToken(data.issueInbound),
        outbound: toNumberToken(data.issueOutbound),
        count: data.transactions.filter((tx) => tx.type === "issue_in" || tx.type === "issue_out" || tx.type === "mint").length,
        note: transferLookupDegraded ? "Transfer 조회 제한으로 24시간 유입·유출 미확정" : data.transferCount === 0 ? "발행 자산 보관 및 배포 흐름 변동 없음" : "발행 자산 보관 및 배포 흐름 관찰"
      },
      redeem: {
        inbound: toNumberToken(data.redeemInbound),
        outbound: toNumberToken(data.redeemOutbound),
        count: data.transactions.filter((tx) => tx.type === "redeem_in" || tx.type === "redeem_out" || tx.type === "burn").length,
        note: transferLookupDegraded ? "Transfer 조회 제한으로 상환 관련 이동 미확정" : data.transferCount === 0 ? "상환 관련 이동 없음" : "상환 관련 이동 관찰"
      }
    },
    transactions: data.transactions,
    risks: [
      ...(transferLookupDegraded ? [{
        level: "WATCH",
        title: "Transfer 조회 제한",
        detail: `관찰 사실: 공급량과 Issue/Redeem 잔액은 갱신됐지만 최근 24시간 Transfer 조회가 제한됐습니다. source=${data.transferLookup?.source || "unknown"}.`
      }] : []),
      {
        level: transferLookupDegraded || data.transferCount > 0 ? "WATCH" : "INFO",
        title: "최근 24시간 전송",
        detail: transferLookupDegraded
          ? "관찰 사실: Transfer 이벤트 조회 제한으로 24시간 전송 수와 거래량은 미확정입니다."
          : `관찰 사실: KGLD Transfer ${data.transferCount}건, 총 ${formatToken(data.volume)} KGLD 이동.`
      },
      {
        level: issuePct >= 50 ? "WATCH" : "INFO",
        title: "Issue 보관 구조",
        detail: `관찰 사실: Issue 컨트랙트 잔액 ${formatToken(data.issueBalance)} KGLD (${issuePct.toFixed(2)}%). 추정: 발행 자산 보관 및 배포 대기 물량이 포함될 수 있습니다.`
      },
      {
        level: data.minted > 0n || data.burned > 0n ? "WATCH" : "INFO",
        title: "공급량 변동",
        detail: `관찰 사실: 최근 24시간 발행 ${formatToken(data.minted)} KGLD, 소각 ${formatToken(data.burned)} KGLD.`
      }
    ],
    actions: [
      ...(transferLookupDegraded ? [{ priority: "P0", text: "Alchemy rate limit으로 Transfer 조회가 제한됨. 다음 실행에서 자동 재조회하며 필요 시 Alchemy 사용량·플랜 확인" }] : []),
      { priority: "P1", text: "Issue 컨트랙트의 보관 잔액과 외부 배포 흐름을 함께 추적" },
      { priority: "P2", text: "발행 또는 소각이 발생한 날에는 관련 트랜잭션 해시와 운영 사유를 대조" },
      { priority: "P3", text: "Redeem 유입·유출이 늘어날 경우 상환 수요 변화와 공급량 변동을 함께 점검" }
    ]
  };
}

async function writeDashboardFile(data) {
  const serialized = `window.KGLD_DASHBOARD_DATA = ${JSON.stringify(data, null, 2)};\n`;
  await fs.writeFile(DASHBOARD_PATH, serialized, "utf8");
}

async function readExistingDashboardFile() {
  const content = await fs.readFile(DASHBOARD_PATH, "utf8");
  const match = content.match(/window\.KGLD_DASHBOARD_DATA\s*=\s*([\s\S]*?);\s*$/);
  if (!match) throw new Error("Could not parse existing dashboard-data.js");
  return JSON.parse(match[1]);
}

function buildRateLimitedDashboardData(existing, error) {
  const risks = Array.isArray(existing.risks) ? existing.risks : [];
  const actions = Array.isArray(existing.actions) ? existing.actions : [];
  return {
    ...existing,
    // Preserve the original data timestamp when a refresh fails.
    refreshFailedAt: asKstString(new Date()),
    allocation: existing.allocation ? { ...existing.allocation, verified: false } : undefined,
    monitor: { ...existing.monitor, transferVerified: false, security: null, refreshFailed: true },
    status: "데이터 제한",
    statusLevel: "watch",
    statusMessage: "관찰 사실: Alchemy rate limit으로 최신 온체인 조회가 제한되었습니다. 추정: 기존 대시보드 값을 유지하고 다음 실행에서 자동 재조회합니다.",
    risks: [
      {
        level: "WATCH",
        title: "Alchemy 조회 제한",
        detail: "관찰 사실: RPC rate limit으로 최신 조회가 실패했습니다. 기존 값을 유지합니다."
      },
      ...risks.filter((risk) => risk.title !== "Alchemy 조회 제한")
    ],
    actions: [
      {
        priority: "P0",
        text: "Alchemy rate limit으로 최신 조회가 보류됨. 다음 스케줄에서 자동 재시도하며 지속 시 Alchemy 사용량·플랜 확인"
      },
      ...actions.filter((action) => action.priority !== "P0")
    ]
  };
}

async function main() {
  requireEnv("TZ");
  try {
    const chainData = await readChainData();
    const dashboardData = buildDashboardData(chainData);
    await writeDashboardFile(dashboardData);
    console.log(`Updated dashboard at block ${chainData.latestBlock} with ${chainData.transferCount} transfers.`);
  } catch (error) {
    if (!isRateLimitError(error)) throw error;
    console.warn(`[dashboard] Rate limit fallback activated: ${error.message}`);
    const existing = await readExistingDashboardFile();
    const dashboardData = buildRateLimitedDashboardData(existing, error);
    await writeDashboardFile(dashboardData);
    console.log("Updated dashboard with rate-limit fallback data.");
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
