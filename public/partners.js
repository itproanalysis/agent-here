import { account } from './account.js';
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n ?? 0).toLocaleString('ko-KR');
const rate = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—');
const esc = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const options = { booking: '예약', purchase: '구매', consultation: '상담' };
export function initPartners({ api, catalog, showError, reload }) {
  let sequence = 0;
  function conversion(box, id) {
    const wrap = document.createElement('details');
    wrap.className = 'conversion';
    wrap.innerHTML = `<summary>전환 기록</summary><p>실제로 완료된 예약·구매·상담만 한 번 기록하세요. 외부 거래를 실행하지 않습니다.</p>
  <label>전환 종류<select required><option value="">선택</option>${Object.entries(options)
    .map(([v, l]) => `<option value="${v}">${l}</option>`)
    .join('')}</select></label>
  <label>거래액 (원, 선택)<input type="number" min="1" max="1000000000000"></label>
  <button class="outline" type="button">확정된 전환 기록</button><p role="alert"></p>`;
    box.append(wrap);
    const select = wrap.querySelector('select'),
      amount = wrap.querySelector('input'),
      btn = wrap.querySelector('button');
    btn.onclick = async () => {
      if (!select.reportValidity() || !amount.reportValidity()) return;
      const kind = select.value;
      btn.disabled = true;
      try {
        await api('conversion', {
          id,
          kind,
          amountKrw: amount.value ? Number(amount.value) : undefined,
        });
        wrap.replaceWith(document.createTextNode(options[kind] + ' 전환 기록됨'));
      } catch (err) {
        wrap.querySelector('[role=alert]').textContent = err.message;
        btn.disabled = false;
      }
    };
  }
  const name = (id) => esc(catalog().services.find((s) => s.id === id)?.name || '외부 서비스');
  function render({ totals: t, rows, recoveries }) {
    const steps = [
      ['매칭 요청', t.matched],
      ['실행 확인', t.executed],
      ['해결 성공', t.solved],
      ['거래 전환', t.converted],
    ];
    const cards = [
      ['작업 성공률', rate(t.solved, t.reported), '성공 / 결과 보고'],
      ['실패 복구율', rate(t.recovered, t.recoveryReports), '복구 성공 / 복구 보고'],
      ['전환율', rate(t.converted, t.executed), '전환 / 실행 확인'],
      [
        '평균 실행 시간',
        t.timings ? fmt(Math.round(t.totalMs / t.timings)) + ' ms' : '—',
        fmt(t.timings) + '건 측정',
      ],
    ];
    $('insights').innerHTML =
      `<div class="statCards">${cards.map(([title, value, explain]) => `<div class="panel">${title}<strong>${value}</strong><small>${explain}</small></div>`).join('')}</div>
  <div class="funnelRow">
  <section class="panel partnerPanel"><h2>매칭부터 전환까지</h2>
  ${steps.map(([label, n]) => `<div class="funnelStep"><span>${label}</span><progress max="${t.matched || 1}" value="${n || 0}" aria-label="${label}"></progress><b>${fmt(n)}건</b></div>`).join('')}
  <p>${t.matched ? '실행 결과 보고 ' + fmt(t.reported) + '건 · 실행 후 결과 대기 ' + fmt(t.executed - t.reported) + '건' : '아직 추천한 경로가 없습니다. 미리보기와 단순 링크 클릭은 집계에서 제외합니다.'}</p></section>
  <section class="panel partnerPanel navy"><div>PARTNER CENTER</div><h2>전환 내역</h2>
  <p>예약 ${fmt(t.bookings)}건 · 구매 ${fmt(t.purchases)}건 · 상담 ${fmt(t.consultations)}건</p>
  <p>보고된 거래액 <strong>${t.amounts ? fmt(t.volumeKrw) + '원' : '—'}</strong> · ${fmt(t.amounts)}건</p>
  <p>보고된 실행 비용 <strong>${t.costs ? fmt(t.costKrw) + '원' : '—'}</strong> · ${fmt(t.costs)}건</p>
  <small>참여자가 보고한 결과입니다. 결제 검증이나 정산은 이뤄지지 않습니다.</small></section></div>
  <section class="panel partnerPanel"><h2>서비스별 성과</h2>
  <div class="tableScroll"><table><thead><tr><th>서비스</th><th>매칭</th><th>실행</th><th>성공 / 보고</th><th>복구 / 보고</th><th>전환</th></tr></thead><tbody>
  ${rows.map((o) => `<tr><td>${name(o.service)}</td><td>${o.matched}</td><td>${o.executed}</td><td>${o.solved} / ${o.reported}</td><td>${o.recovered} / ${o.recoveryReports}</td><td>${o.converted}</td></tr>`).join('') || '<tr><td colspan="6">선택한 기간에 집계된 서비스가 없습니다.</td></tr>'}
  </tbody></table></div><p>요청을 생성한 시각 기준입니다. 첫 추천 서비스에만 집계하며, 복구로 새 경로를 추천하면 별도 요청으로 셉니다. 유료 노출은 없습니다.</p></section>
  <section class="panel partnerPanel"><h2>실패 유형별 복구 경험</h2>
  ${recoveries.map((o) => `<div class="partnerEntry"><span>${esc(catalog().failures[o.failure])}</span><strong>${o.previous ? o.previous.split(',').map(name).join(' · ') : '외부 서비스'} → ${name(o.service)}</strong><b>${o.recovered} / ${o.reports}건 복구</b></div>`).join('') || '<p>대체 경로의 실행 결과를 기록하면 여기에 표시됩니다.</p>'}</section>
  <details class="panel partnerPanel"><summary>성과 수수료 모의 계산</summary><p>선택한 범위의 전환 건수 또는 보고된 거래액을 사용합니다. 계약이나 결제는 발생하지 않습니다.</p>
  <div class="estimate"><label>계산 방식<select id="feeMode"><option value="cpa">CPA · 전환 한 건당 원</option><option value="cps">CPS · 거래액의 %</option></select></label>
  <label>가정한 단가 또는 비율<input type="number" id="fee" min="0" max="100000000" placeholder="직접 입력"></label><output id="estimateResult">—</output></div></details>`;
    function estimate() {
      const cps = $('feeMode').value === 'cps',
        fee = $('fee'),
        base = cps ? t.volumeKrw : t.converted;
      fee.max = cps ? 100 : 1e8;
      fee.step = cps ? '0.01' : '1';
      $('estimateResult').textContent =
        fee.value && fee.validity.valid && base
          ? fmt(Math.round((base * Number(fee.value)) / (cps ? 100 : 1))) + '원'
          : '—';
    }
    $('feeMode').onchange = () => {
      $('fee').value = '';
      estimate();
    };
    $('fee').oninput = estimate;
  }
  function populate() {
    const selected = account.service || $('scopeService').value,
      services = catalog().services;
    $('scopeService').replaceChildren(
      new Option('모든 서비스', ''),
      ...services.map((s) => new Option(s.name, s.id)),
    );
    $('scopeService').value = selected;
    if (!$('providerTopic').options.length)
      for (const [id, label] of Object.entries(catalog().topics))
        $('providerTopic').add(new Option(label, id));
    $('localServices').innerHTML = services
      .filter((s) => s.custom)
      .map(
        (s) =>
          `<div class="partnerEntry"><strong>${name(s.id)}</strong><span>${esc(new URL(s.url).hostname)} · ${s.active ? '추천 중' : '추천 중지'}</span><button class="outline" data-state="${s.id}">${s.active ? '추천 중지' : '추천 재개'}</button></div>`,
      )
      .join('');
  }
  async function refresh() {
    const ticket = ++sequence;
    try {
      populate();
      const data = await api('partner_stats', {
        days: Number($('scopeDays').value),
        service: $('scopeService').value || undefined,
      });
      if (ticket === sequence) render(data);
    } catch (err) {
      showError(err);
    }
  }
  async function change(payload) {
    $('providerError').textContent = '';
    try {
      await api('providers', payload);
      if (!payload.id) $('providerForm').reset();
      await reload();
      await refresh();
    } catch (err) {
      $('providerError').textContent = err.message;
    }
  }
  $('providerForm').onsubmit = (e) => {
    e.preventDefault();
    change({
      name: $('providerName').value,
      topic: $('providerTopic').value,
      url: $('providerUrl').value,
    });
  };
  $('localServices').onclick = (e) => {
    const id = e.target.dataset.state;
    if (id) change({ id, active: !catalog().services.find((s) => s.id === id).active });
  };
  $('updateStats').onclick = $('scopeService').onchange = $('scopeDays').onchange = refresh;
  return { refresh, conversion };
}
