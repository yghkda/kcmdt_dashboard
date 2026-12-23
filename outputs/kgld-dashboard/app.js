const data = window.KGLD_DASHBOARD_DATA;

const shortAddress = (address) => `${address.slice(0, 6)}...${address.slice(-4)}`;
const etherscan = (type, value) => `https://etherscan.io/${type}/${value}`;
const tokenEventsUrl = (address = data.contracts.token) => `${etherscan("address", address)}#events`;
const formatToken = (value) => Number(value).toLocaleString("ko-KR", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 8
});

const splitStatusMessage = (message) => {
  const normalized = String(message || "").replace(/\s+/g, " ").trim();
  const inferenceMarkers = ["추정:", "운영 판단:"];
  const marker = inferenceMarkers.find((item) => normalized.includes(item));

  if (!marker) {
    return {
      observed: normalized || "최근 온체인 데이터를 기준으로 상태를 집계했습니다.",
      inference: "추가 이상 징후는 위험 모니터와 Today's Action Brief에서 확인하세요."
    };
  }

  const [observed, inference] = normalized.split(marker);
  return {
    observed: observed.replace(/^관찰 사실:\s*/, "").trim(),
    inference: inference.trim()
  };
};

const getKpi = (label) => data.kpis.find((item) => item.label === label);
const withKpi = (label, extras = {}) => {
  const item = getKpi(label);
  return item ? { ...item, ...extras } : null;
};
const totalSupply = getKpi("총공급량") || data.kpis[0];
const transferCount = getKpi("24시간 전송") || data.kpis[1];
const minted = getKpi("발행") || data.kpis[3];
const burned = getKpi("소각") || data.kpis[4];
const issueShare = getKpi("Issue 보관 비중") || data.kpis[5];
const statusCopy = splitStatusMessage(data.statusMessage);
const circulatingValue = data.balances.circulating.value;
const transferUnavailable = data.monitor?.transferVerified === false || data.status === "데이터 제한";
const transferValue = (value) => transferUnavailable ? "미검증" : value;

document.getElementById("updated-at").textContent = `업데이트 ${data.updatedAt}`;
document.getElementById("period-label").textContent = data.period;
document.getElementById("block-label").textContent = `Block ${data.latestBlock.toLocaleString("ko-KR")}`;
document.getElementById("status-badge").textContent = data.status;
document.getElementById("status-badge").classList.add(data.statusLevel);
document.getElementById("observed-message").textContent = statusCopy.observed;
document.getElementById("inference-message").textContent = statusCopy.inference;
document.getElementById("hero-supply").textContent = `${totalSupply.value} KGLD`;
document.getElementById("hero-issue-balance").textContent = `${formatToken(data.balances.issue.value)} KGLD`;
document.getElementById("hero-redeem-balance").textContent = `${formatToken(data.balances.redeem.value)} KGLD`;
document.getElementById("supply-meter-fill").style.width = `${Math.min(100, data.balances.issue.percentage)}%`;
document.getElementById("donut-total").textContent = totalSupply.value;

document.getElementById("hero-brief").innerHTML = [
  ["24h 전송", transferValue(`${transferCount.value}${transferCount.unit}`)],
  ["발행 / 소각", transferValue(`${minted.value} / ${burned.value} KGLD`)],
  ["Issue 보관", `${issueShare.value}${issueShare.unit}`],
  ["유통 추정", `${formatToken(circulatingValue)} KGLD`]
].map(([label, value]) => `
  <div class="brief-chip">
    <span>${label}</span>
    <strong>${value}</strong>
  </div>
`).join("");

document.querySelectorAll("[data-scroll-target]").forEach((button) => {
  button.addEventListener("click", () => {
    const target = document.getElementById(button.dataset.scrollTarget);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
});

const copyButton = document.getElementById("copy-summary");
copyButton.addEventListener("click", async () => {
  const summary = [
    `KGLD ${data.period} 온체인 요약`,
    `상태: ${data.status}`,
    `총공급량: ${totalSupply.value} ${totalSupply.unit}`,
    `24시간 전송: ${transferCount.value}${transferCount.unit}`,
    `발행/소각: ${minted.value}/${burned.value} KGLD`,
    `Issue 보관: ${formatToken(data.balances.issue.value)} KGLD (${issueShare.value}${issueShare.unit})`,
    `Redeem 잔액: ${formatToken(data.balances.redeem.value)} KGLD`,
    `업데이트: ${data.updatedAt}`
  ].join("\n");

  try {
    await navigator.clipboard.writeText(summary);
    copyButton.textContent = "복사 완료";
    copyButton.classList.add("copied");
  } catch {
    copyButton.textContent = "복사 실패";
  }

  window.setTimeout(() => {
    copyButton.textContent = "요약 복사";
    copyButton.classList.remove("copied");
  }, 1600);
});

[
  ["token-link", "token", data.contracts.token],
  ["issue-link", "address", data.contracts.issue],
  ["redeem-link", "address", data.contracts.redeem]
].forEach(([id, type, address]) => {
  const link = document.getElementById(id);
  link.href = etherscan(type, address);
  link.textContent += ` ${shortAddress(address)} ↗`;
});

const kpiDisplay = [
  withKpi("24시간 거래량", { note: "최근 24시간 합산", link: tokenEventsUrl() }),
  withKpi("발행", { note: "최근 24시간 mint", link: tokenEventsUrl() }),
  withKpi("소각", { note: "최근 24시간 burn", link: tokenEventsUrl() }),
  { label: "Redeem 잔액", value: formatToken(data.balances.redeem.value), unit: "KGLD", note: "현재 컨트랙트 잔액", tone: data.balances.redeem.value > 0 ? "watch" : "neutral", link: etherscan("address", data.contracts.redeem) },
  { label: "기타 유통", value: formatToken(circulatingValue), unit: "KGLD", note: "Issue/Redeem 외 보유량", tone: circulatingValue > 0 ? "watch" : "neutral", link: tokenEventsUrl() },
  issueShare ? { ...issueShare, note: "현재 공급 분포", link: etherscan("address", data.contracts.issue) } : null
].filter(Boolean);

document.getElementById("kpi-grid").innerHTML = kpiDisplay.map((kpi, index) => `
  <article class="kpi-card ${kpi.tone} ${index === 0 ? "primary" : ""}">
    <div class="kpi-label">${kpi.label}</div>
    <div class="kpi-value">${transferUnavailable && ["24시간 거래량", "발행", "소각"].includes(kpi.label) ? "미검증" : kpi.value}<span class="kpi-unit">${transferUnavailable && ["24시간 거래량", "발행", "소각"].includes(kpi.label) ? "" : kpi.unit}</span></div>
    <div class="kpi-change">${escapeHtml(kpi.change && kpi.change !== "0" ? kpi.change : kpi.note || "현재 관찰값")}</div>
    ${kpi.link ? `<a class="inline-detail-link" href="${escapeHtml(kpi.link)}" target="_blank" rel="noreferrer">Etherscan</a>` : ""}
  </article>
`).join("");

const activityConfig = [
  ["Issue · 발행 자산 보관", data.activity.issue, etherscan("address", data.contracts.issue)],
  ["Redeem", data.activity.redeem, etherscan("address", data.contracts.redeem)]
];

document.getElementById("activity-list").innerHTML = activityConfig.map(([name, item, link]) => `
  <div class="activity-row">
    <div>
      <div class="activity-name">${name}</div>
      <div class="activity-meta">${transferUnavailable ? "유입·유출 미검증" : `유입 ${formatToken(item.inbound)} · 유출 ${formatToken(item.outbound)} KGLD`}</div>
    </div>
    <span class="activity-state">${transferUnavailable ? "Transfer 조회 결과 미검증" : item.note}<a class="inline-detail-link" href="${escapeHtml(link)}" target="_blank" rel="noreferrer">Etherscan</a></span>
  </div>
`).join("");

const operationsStatusLabel = {
  normal: "정상",
  watch: "관찰",
  check_required: "확인 필요",
  critical: "긴급"
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;"
  }[char]));
}

const buildOperationsBrief = () => {
  const hasCriticalRisk = data.risks.some((risk) => String(risk.level).toLowerCase() === "alert");
  const hasWatchRisk = data.risks.some((risk) => String(risk.level).toLowerCase() === "watch");
  const operationsStatus = hasCriticalRisk
    ? "critical"
    : data.statusLevel === "alert"
      ? "check_required"
      : hasWatchRisk || data.statusLevel === "watch"
        ? "watch"
        : "normal";
  const issueActivity = data.activity?.issue || {};
  const redeemActivity = data.activity?.redeem || {};

  return {
    title: "Today's Operations Brief",
    operationsStatus,
    headline: operationsStatus === "normal"
      ? "KGLD 컨트랙트와 주요 운영 잔액에서 즉시 확인이 필요한 이상은 없습니다."
      : operationsStatus === "watch"
        ? "KGLD 운영 데이터에 관찰 항목이 있어 정기 점검 시 우선 확인이 필요합니다."
        : "KGLD 운영 데이터에 확인이 필요한 신호가 있습니다.",
    supplyCheck: `총공급량 ${totalSupply.value} KGLD와 주요 보관 잔액을 기준으로 확인했습니다.`,
    issueCheck: `Issue 보관량 ${formatToken(data.balances.issue.value)} KGLD · 유입 ${transferValue(formatToken(issueActivity.inbound || 0))} · 유출 ${transferValue(formatToken(issueActivity.outbound || 0))}.`,
    redeemCheck: `Redeem 잔액 ${formatToken(data.balances.redeem.value)} KGLD · 유입 ${transferValue(formatToken(redeemActivity.inbound || 0))} · 유출 ${transferValue(formatToken(redeemActivity.outbound || 0))}.`,
    riskCheck: hasCriticalRisk
      ? "경보 수준 위험 항목이 있어 원인 확인이 필요합니다."
      : hasWatchRisk
        ? "관찰 수준 위험 항목이 있습니다."
        : "기존 운영 지표에서 즉시 확인이 필요한 경보 항목은 없습니다.",
    immediateAction: operationsStatus === "normal"
      ? "정기 모니터링을 유지하세요."
      : "위험 모니터와 최근 거래를 우선 확인하세요."
  };
};


const actionBrief = buildOperationsBrief();
const actionStatus = document.getElementById("today-action-status");
actionStatus.textContent = operationsStatusLabel[actionBrief.operationsStatus] || actionBrief.operationsStatus;
actionStatus.className = `action-status-pill ${actionBrief.operationsStatus}`;
document.getElementById("today-action-brief-content").innerHTML = `
    <p class="action-brief-headline">${escapeHtml(actionBrief.headline)}</p>
    <div class="operations-check-grid">
      <div><span>Supply</span><strong>${escapeHtml(actionBrief.supplyCheck)}</strong></div>
      <div><span>Issue</span><strong>${escapeHtml(actionBrief.issueCheck)}</strong></div>
      <div><span>Redeem</span><strong>${escapeHtml(actionBrief.redeemCheck)}</strong></div>
      <div><span>Risk</span><strong>${escapeHtml(actionBrief.riskCheck)}</strong></div>
    </div>
    <div class="operations-immediate"><span>Immediate Action</span><strong>${escapeHtml(actionBrief.immediateAction)}</strong></div>
  `;

document.getElementById("transaction-count").textContent = transferUnavailable ? "미검증" : `${data.transactions.length}건`;
document.getElementById("transaction-content").innerHTML = !transferUnavailable && data.transactions.length
  ? `<div class="transaction-table">${data.transactions.map((tx) => `
      <div class="transaction-row">
        <span>${tx.time}</span>
        <strong>${tx.type}</strong>
        <span>${tx.amount} KGLD</span>
        <a href="${etherscan("tx", tx.hash)}" target="_blank" rel="noreferrer">${shortAddress(tx.hash)}</a>
      </div>
    `).join("")}</div>`
  : `<div class="empty-state"><div><strong>${transferUnavailable ? "최근 거래 미검증" : "최근 24시간 거래가 없습니다"}</strong><span>${transferUnavailable ? "Transfer 조회 또는 갱신 실패" : "새로운 Transfer 이벤트가 감지되면 이 영역에 표시됩니다."}</span></div></div>`;

const allocation = data.allocation;
const allocationVerified = allocation?.verified === true;
const allocationRows = [
  ["운영 컨트랙트 · Issue", allocation?.issue, "var(--gold)", data.contracts.issue],
  ["운영 컨트랙트 · Redeem", allocation?.redeem, "var(--mint)", data.contracts.redeem],
  ["미분류 주소 잔액", allocation?.unclassified, "var(--slate)"],
  ["발행사 보유 자산", null, "transparent"],
  ["MM 보유 자산", null, "transparent"],
  ["거래소 보유 자산", null, "transparent"],
  ["기타 외부 지갑", null, "transparent"],
  ["Treasury / Escrow", null, "transparent"]
];

const allocationTotal = Number(allocation?.total);
let accumulated = 0;
const segments = [];
document.getElementById("balance-list").innerHTML = allocationRows.map(([label, value, color, address]) => {
  const known = allocationVerified && value != null;
  const percentage = known && allocationTotal > 0 ? Number(value) / allocationTotal * 100 : 0;
  if (known && percentage > 0) {
    segments.push(`${color} ${accumulated}% ${accumulated + percentage}%`);
    accumulated += percentage;
  }
  const displayPercent = percentage > 0 && percentage < 0.01 ? "<0.01" : percentage.toFixed(2);
  return `<div class="balance-row">
    <span class="color-key" style="background:${color}"></span>
    <span class="balance-name">${label}</span>
    <span class="balance-value">${known ? escapeHtml(value) + " KGLD" : address || label === "미분류 주소 잔액" || value != null ? "미검증" : "미연동"}
      ${known && allocationTotal > 0 ? `<span>${escapeHtml(displayPercent)}%</span>` : ""}
      ${address ? `<a class="inline-detail-link" href="${etherscan("address", address)}" target="_blank" rel="noreferrer">Etherscan</a>` : ""}
    </span>
  </div>`;
}).join("");
document.getElementById("donut-total").textContent = allocationVerified ? formatToken(allocation.total) : "미검증";
document.getElementById("donut").style.background = segments.length ? `conic-gradient(${segments.join(",")})` : "var(--slate)";
document.getElementById("allocation-check").textContent = allocationVerified
  ? "동일 블록의 정수 단위 잔액 합계 = Total Supply 검증 완료. 미분류 잔액에는 확인되지 않은 모든 주소가 포함됩니다. 분류는 온체인 보유 위치 기준입니다."
  : "정합성 미검증 · 동일 블록 기준 데이터 수집 대기 또는 갱신 실패.";

const monitor = data.monitor;
const verifiedTransfers = monitor?.transferVerified === true;
const supplyChanged = verifiedTransfers && (Number(monitor.minted) > 0 || Number(monitor.burned) > 0);
const security = monitor?.security;
const counts = security?.standardEventCounts;
const pauseCount = counts ? counts.paused + counts.unpaused : null;
const pauseState = security?.paused === true ? "paused() = true" : security?.paused === false ? "paused() = false" : "현재 상태 미검증";
const proxyState = security?.implementationSlotPresent === true ? "EIP-1967 구현 슬롯 값 확인" : "프록시 구조 미검증";
const eventDetail = (count, name) => count == null
  ? `${name} 표준 토픽 조회 미검증`
  : `${name} 표준 토픽 ${count}건 · 배포 ABI 미확인`;
const abiUnknown = "배포 컨트랙트 ABI 및 이벤트 정의를 확인하지 못했습니다.";
const lastUpdate = Date.parse(data.updatedAt.replace(" KST", "+09:00").replace(" ", "T"));
const elapsedHours = (Date.now() - lastUpdate) / 3600000;
const stale = Number.isFinite(elapsedHours) && elapsedHours > 24;
const securityLookupIncomplete = !counts || security?.paused == null || security?.implementationSlotPresent == null;
const riskChecks = [
  ["공급량 변동 · Mint / Burn", verifiedTransfers ? supplyChanged ? "watch" : "info" : "unverified",
    verifiedTransfers ? `발행 ${monitor.minted} / 소각 ${monitor.burned} KGLD · Transfer 이벤트 기준` : "감시 범위의 Transfer 조회 결과 미검증."],
  ["Pause / Unpause", pauseCount > 0 || security?.paused === true ? "watch" : "unverified",
    `${pauseState} · ${eventDetail(pauseCount, "Pause/Unpause")}`],
  ["관리자 권한 부여 / 회수", counts && counts.roleGranted + counts.roleRevoked + counts.adminChanged + counts.ownershipTransferred > 0 ? "watch" : "unverified",
    counts ? `RoleGranted ${counts.roleGranted}건 · RoleRevoked ${counts.roleRevoked}건 · 관리자/소유자 변경 ${counts.adminChanged + counts.ownershipTransferred}건 · 배포 ABI 미확인` : "표준 권한 이벤트 조회 미검증."],
  ["Freeze / Unfreeze", "unverified", abiUnknown],
  ["forcedTransfer", "unverified", abiUnknown],
  ["컨트랙트 업그레이드", counts?.upgraded > 0 ? "watch" : "unverified",
    `${proxyState} · ${eventDetail(counts?.upgraded, "Upgraded")}`],
  ["비정상 자산 이동", verifiedTransfers && monitor.transferCount > 0 ? "watch" : "unverified",
    verifiedTransfers ? `Transfer ${monitor.transferCount}건 · 이상 판단 기준 미확정` : "Transfer 조회 결과 미검증."],
  ["데이터 수집 상태", !verifiedTransfers || securityLookupIncomplete ? "unverified" : stale ? "watch" : "info",
    verifiedTransfers ? `Transfer 조회 완료 · ${monitor.transferSource} · 갱신 후 ${Math.max(0, Math.floor(elapsedHours))}시간${securityLookupIncomplete ? " · 보안 조회 일부 미검증" : ""}${stale ? " · 일일 갱신 주기 경과" : ""}` : "최근 24시간 전체 범위 조회를 검증하지 못했습니다."]
];
const stateLabel = { info: "정상", watch: "확인 필요", alert: "경고", unverified: "미검증", unsupported: "미지원" };
document.getElementById("risk-list").innerHTML = riskChecks.map(([title, state, detail]) => `<div class="risk-row">
  <span class="risk-level ${state}">${stateLabel[state]}</span>
  <div><div class="risk-title">${title}</div><div class="risk-detail">${escapeHtml(detail)}</div>
  <a class="inline-detail-link" href="${tokenEventsUrl()}" target="_blank" rel="noreferrer">온체인 이벤트</a></div>
</div>`).join("");
const kst = (date) => new Date(date).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) + " KST";
document.getElementById("monitor-period").textContent = monitor?.blockTime
  ? `감시 기간 ${kst(monitor.periodStart)} ~ ${kst(monitor.blockTime)} · 매일 갱신 · ${data.refreshFailedAt ? "최근 갱신 실패 " + data.refreshFailedAt : "수집 " + data.updatedAt}`
  : `최근 24시간 · 저장된 수집 시각 ${data.updatedAt} · 감시 범위 미검증`;
document.getElementById("source-summary").textContent = `Ethereum Mainnet · Alchemy RPC · Block ${data.latestBlock} · Last Updated ${data.updatedAt}`;
document.getElementById("source-addresses").innerHTML = Object.entries(data.contracts).map(([name, address]) =>
  `<a href="${etherscan("address", address)}" target="_blank" rel="noreferrer">${escapeHtml(name)} · ${escapeHtml(address)}</a>`
).join("");
