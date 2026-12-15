const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const money = (value) => value.toLocaleString('ko-KR') + '원';
const date = (value) =>
  new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
const check = (id, title, ticked = false) =>
  `<label class="option"><input id="${id}" type="checkbox" ${ticked ? 'checked' : ''}>${title}</label>`;
const number = (id, title, value, max, min = 1, required = true) =>
  `<label>${title}<input id="${id}" type="number" min="${min}" max="${max}" value="${esc(value)}" ${required ? 'required' : ''}></label>`;
export function initExchange({ api, icon, cities, hotelResult }) {
  const box = $('workbench');
  function close() {
    box.replaceChildren();
    box.hidden = true;
  }
  function open(title, subtitle, fields, submit) {
    box.hidden = false;
    box.innerHTML = `<div class="row"><h2>${title}</h2><button class="plain" id="hideWork" aria-label="닫기">${icon('x')}</button></div>
  <p class="workNote">${subtitle}</p><form id="workForm">${fields}<p role="alert" id="workError"></p>
  <button class="primary" id="workSubmit">${submit}</button></form><div id="workResults" aria-live="polite"></div>`;
    $('hideWork').onclick = close;
    const form = $('workForm'),
      results = $('workResults'),
      error = $('workError'),
      button = $('workSubmit');
    let revision = 0;
    function clear() {
      revision++;
      results.replaceChildren();
      error.textContent = '';
    }
    form.oninput = clear;
    box.scrollIntoView({ block: 'start' });
    return {
      clear,
      submit(fn) {
        form.onsubmit = async (e) => {
          e.preventDefault();
          clear();
          const ticket = revision;
          button.disabled = true;
          button.textContent = '확인 중…';
          try {
            const render = await fn();
            if (form.isConnected && ticket === revision) {
              render(results);
              results.scrollIntoView({ block: 'nearest' });
            }
          } catch (err) {
            if (ticket === revision) error.textContent = err.message;
          } finally {
            button.disabled = false;
            button.textContent = submit;
          }
        };
      },
    };
  }
  function hotel(intent, result) {
    const work = open(
      '호텔 요금 조회',
      '입력한 조건만 슈퍼프라이스호텔로 보냅니다. 예약이나 결제는 진행하지 않습니다.',
      `
   <div class="fieldGrid">
   <label>목적지<select required id="destination"><option value="">선택</option>${Object.entries(
     cities(),
   )
     .map(
       ([id, name]) =>
         `<option value="${id}" ${id === intent.destination ? 'selected' : ''}>${name}</option>`,
     )
     .join('')}</select></label>
   <label>체크인<input id="checkIn" type="date" required value="${esc(intent.checkIn)}"></label>
   <label>체크아웃 ${intent.nights ? '· ' + intent.nights + '박' : ''}<input id="checkOut" type="date" required value="${esc(intent.checkOut)}"></label>
   ${number('adults', '성인 수', intent.adults, 8)}${number('rooms', '객실 수', intent.rooms, 4)}
   <label>아동 나이 · 없으면 ‘없음’<input id="children" placeholder="예) 5, 8" required></label>
   <label>국적 · 두 글자 국가 코드<input required id="nation" placeholder="예) KR" maxlength="2" pattern="[a-zA-Z]{2}"></label>
   ${number('maxTotal', '전체 숙박 예산 상한 (원)', intent.budget, 10000000, 30000, !!intent.budget)}
   ${check('breakfast', '조식 포함 필수', intent.breakfast)}
   </div>
   <p class="workNote">무료 취소 가능 객실만 조회합니다. 예산을 비우면 공급사 조회 상한 1,000만 원이 적용됩니다. 입력한 필수 조건과 원래 요청이 같은지 확인하세요.</p>
   <label class="option"><input id="consent" type="checkbox" required>위 검색 조건을 공급사에 전달하는 데 동의합니다.</label>
   `,
      '동의한 조건으로 요금 조회',
    );
    $('workForm').addEventListener('input', (e) => {
      if (e.target.id !== 'consent') $('consent').checked = false;
    });
    work.submit(async () => {
      const kids = $('children').value.trim();
      if (kids !== '없음' && !/^\d{1,2}(?:\s*,\s*\d{1,2}){0,7}$/.test(kids))
        throw Error('아동의 나이를 쉼표로 구분하거나 없음으로 입력하세요.');
      const checkIn = $('checkIn').value;
      const checkOut = $('checkOut').value;
      const sameDates = checkIn === (intent.checkIn || '') && checkOut === (intent.checkOut || '');
      const data = await api('hotel_quotes', {
        destination: $('destination').value,
        checkIn,
        checkOut,
        nights: sameDates ? (intent.nights ?? undefined) : undefined,
        adults: +$('adults').value,
        rooms: +$('rooms').value,
        childrenAges: kids === '없음' ? [] : kids.split(',').map(Number),
        guestNationality: $('nation').value.toUpperCase(),
        maxTotal: +$('maxTotal').value || undefined,
        breakfast: $('breakfast').checked,
        consent: $('consent').checked,
      }).catch(async (error) => {
        if (error.status === 502) await hotelResult(result, 'error');
        throw error;
      });
      if (data.live) await hotelResult(result, data.offers.length ? 'matched' : 'empty');
      return (results) => {
        results.innerHTML =
          `<h3>조건과 일치하는 객실 · ${data.offers.length}건</h3><p class="workNote">${esc(data.source)} · ${date(data.checked)} KST 조회 · 응답 페이지에서 총액이 낮은 최대 5건입니다. 최종 요금과 유효 시간을 원문에서 확인하세요.</p>` +
          data.offers
            .map(
              (
                o,
              ) => `<article class="bidResult"><strong>${o.test ? '[테스트] ' : ''}${esc(o.hotel)} · ${money(o.total)}</strong>
     <p>${esc(o.room)} · ${o.breakfast ? '조식 포함' : '조식 포함 미확인'} · 무료 취소 기한 ${esc(o.cancellationDeadline)}</p>
     <p>요금 유효 시각 ${esc(o.expiresAt)}${o.payAtProperty ? ' · 총액 중 현장 결제 ' + esc(o.payAtProperty) + ' ' + esc(o.propertyCurrency) : ''}</p>
     <small>조회 번호 ${esc(o.id)}</small>${o.url ? external(o.url, '숙소 확인') : ''}</article>`,
            )
            .join('') +
          (!data.offers.length
            ? '<p>조건과 유효성을 모두 확인한 객실이 없습니다. 같은 조건으로 대체 경로를 확인해 보세요.</p>'
            : '') +
          (data.resultsUrl ? external(data.resultsUrl, '공급사 검색 결과 확인') : '');
      };
    });
  }
  function external(url, label) {
    return `<a class="plain" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
  }
  function bids(intent) {
    const work = open(
      '인테리어 제안 비교',
      '직접 받은 견적을 입력하세요. 조건이 확인된 제안부터 낮은 총액순으로 정리합니다. 입력값은 비교에만 사용하고 저장하지 않습니다.',
      `
  <div class="fieldGrid">
  <label>시공 지역<input id="areaRegion" required maxlength="32" placeholder="시·도만 입력" value="${esc(intent?.region)}"></label>
  ${number('areaSize', '면적 (평)', intent?.area, 100000)}
  ${number('limit', '총예산 (원)', intent?.budget, 1e12)}
  </div><div class="bidLine">${check('design', '시안 필수', intent?.design)}${check('consult', '시공 상담 필수', intent?.consult)}
  <button id="sampleOffers" class="plain" type="button">예시 견적 불러오기</button></div>
  <p id="sampleNote" hidden>자료의 예시 견적입니다. A는 AI 시안, B는 방문 견적, C는 빠른 착공을 제시했습니다. 명시되지 않은 조건은 미확인으로 둡니다.</p>
  <div id="offers"></div>
  <button class="outline" id="addOffer" type="button">+ 제안 추가</button>`,
      '제안 비교하기',
    );
    $('areaSize').step = '0.1';
    const rows = $('offers');
    for (const id of ['areaRegion', 'areaSize'])
      $(id).oninput = () => {
        for (const row of rows.children) row.querySelectorAll('select')[2].value = '';
      };
    function add(name = '', total = '', design = '', consult = '', available = '') {
      if (rows.children.length >= 12) return;
      const row = document.createElement('div');
      row.className = 'bidRow';
      const select = (label, val) =>
        `<label>${label}<select><option value="">미확인</option><option value="yes" ${val === 'yes' ? 'selected' : ''}>충족</option><option value="no" ${val === 'no' ? 'selected' : ''}>불충족</option></select></label>`;
      row.innerHTML = `<label>공급사<input maxlength="60" required placeholder="이름 또는 별칭" value="${esc(name)}"></label><label>총액 (원)<input type="number" min="1" max="1000000000000" required value="${total}"></label>${select('시안', design)}${select('시공 상담', consult)}${select('지역·면적·일정', available)}
    <button class="plain" type="button" aria-label="제안 삭제">${icon('trash-2')}</button>`;
      row.querySelector('button').onclick = () => {
        row.remove();
        work.clear();
        if (!rows.children.length) add();
        $('addOffer').disabled = false;
      };
      rows.append(row);
      work.clear();
      $('addOffer').disabled = rows.children.length >= 12;
    }
    add();
    add();
    $('addOffer').onclick = () => add();
    $('sampleOffers').onclick = () => {
      if (
        [...rows.querySelectorAll('input,select')].some((i) => i.value) &&
        !confirm('현재 입력한 제안과 비교 조건을 예시로 바꿀까요?')
      )
        return;
      rows.replaceChildren();
      $('areaRegion').value = '서울';
      $('areaSize').value = 30;
      $('limit').value = 40000000;
      $('design').checked = $('consult').checked = true;
      add('공급사 A', 38000000, 'yes');
      add('공급사 B', 35000000);
      add('공급사 C', 40000000);
      $('sampleNote').hidden = false;
    };
    work.submit(async () => {
      const offers = [...rows.children].map((row) => {
        const [name, total] = row.querySelectorAll('input');
        const [design, consult, available] = [...row.querySelectorAll('select')].map((s) =>
          s.value ? s.value === 'yes' : null,
        );
        return { name: name.value, total: +total.value, design, consult, available };
      });
      const budget = +$('limit').value,
        design = $('design').checked,
        consult = $('consult').checked;
      const data = await api('compare_offers', { budget, design, consult, offers });
      return (results) => {
        results.innerHTML =
          '<h3>' +
          (data.recommendedIndex === null
            ? '모든 필수 조건이 확인된 제안이 없습니다.'
            : '조건을 충족한 제안을 확인하세요.') +
          '</h3>' +
          data.offers
            .map(
              (
                o,
              ) => `<article class="bidResult"><div class="bidLine"><strong>${esc(o.name)} · ${money(o.total)}</strong>
     <span class="bidStatus ${o.status}">${o.index === data.recommendedIndex ? '추천' : { match: '조건 충족', check: '확인 필요', excluded: '제외' }[o.status]}</span></div>
     <p>${o.remaining < 0 ? '예산 초과 ' : '예산 잔액 '}${money(Math.abs(o.remaining))}${o.unmet.length ? ' · 불충족 항목 ' + o.unmet.join(', ') : ''}${o.unknown.length ? ' · 확인 필요 ' + o.unknown.join(', ') : ''}</p>
     ${o.status === 'match' ? `<button class="plain" data-draft="${o.index}">상담 요청서 검토</button>` : ''}</article>`,
            )
            .join('') +
          '<div id="reviewBid"></div>';
        results.querySelectorAll('[data-draft]').forEach(
          (btn) =>
            (btn.onclick = () => {
              const o = offers[Number(btn.dataset.draft)];
              const draft = [
                o.name + ' 담당자님께',
                $('areaRegion').value + ' ' + $('areaSize').value + '평 인테리어 상담을 요청합니다.',
                '제안 총액 ' +
                  money(o.total) +
                  ' 기준으로 ' +
                  [design ? '시안' : '', consult ? '시공 상담' : '', '공사 범위', '추가 비용', '일정']
                    .filter(Boolean)
                    .join(', ') +
                  '을 확인해 주세요.',
              ].join('\n');
              const review = $('reviewBid');
              review.innerHTML =
                '<label>상담 요청서 초안<textarea rows="5"></textarea></label><label class="option"><input type="checkbox">공유할 내용을 검토했고 이 초안의 복사에 동의합니다.</label><button class="outline" disabled>요청서 복사</button><small>외부로 자동 발송되지 않습니다.</small>';
              const text = review.querySelector('textarea'),
                approve = review.querySelector('input'),
                copy = review.querySelector('button');
              text.value = draft;
              text.oninput = () => {
                approve.checked = false;
                copy.disabled = true;
                copy.textContent = '요청서 복사';
              };
              approve.onchange = () => (copy.disabled = !approve.checked);
              copy.onclick = async () => {
                try {
                  await navigator.clipboard.writeText(text.value);
                  copy.textContent = '복사 완료';
                } catch {
                  text.select();
                  copy.textContent = '직접 복사해 주세요';
                }
              };
              review.scrollIntoView({ block: 'nearest' });
            }),
        );
      };
    });
  }
  function attach(result) {
    const p = result.intent;
    const first = result.routes[0];
    const section = document.createElement('div');
    section.className = 'intent';
    if (first)
      section.innerHTML = `<p class="basis">${esc(first.reason)} · ${first.stats.count ? '최근 보고 ' + first.stats.count + '건 중 성공 ' + first.stats.success + '건' : '아직 실행 결과 보고 없음'}</p>`;
    if (p) {
      if (first?.id === 'ohouse' && (p.design || p.consult))
        section.innerHTML +=
          '<p>이 경로에서는 사례를 탐색할 수 있어요. 시안과 시공 상담 가능 여부는 별도 확인이 필요합니다.</p>';
      section.innerHTML += `<div class="chips">${p.conditions.map((c) => `<span>${esc(c)}</span>`).join('')}</div>${p.missing.length ? `<p>추가 확인 · ${esc(p.missing.join(', '))}</p>` : ''}`;
      if (result.topic === 'interior' || first?.id === 'superprice') {
        const action = document.createElement('button');
        action.className = 'outline';
        action.innerHTML =
          result.topic === 'hotel'
            ? '호텔 조회 조건 확인 ' + icon('arrow-right')
            : '공급사 제안 비교 ' + icon('arrow-right');
        action.onclick = () => (result.topic === 'hotel' ? hotel(p, result) : bids(p));
        section.append(action);
      }
    }
    if (section.children.length)
      $('detail').insertBefore(section, $('detail').querySelector('.alternative,.report'));
  }
  return { close, attach, bids };
}
