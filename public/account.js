const $ = (id) => document.getElementById(id);
export const account = { hosted: false, role: 'local' };
export function connect() {
  if (account.hosted && !$('accountDialog').open) $('accountDialog').showModal();
}
export function canUse(page) {
  if (!page || page === 'plaza') return true;
  if (['local', 'admin'].includes(account.role)) return true;
  if (account.role === 'partner') return page === 'partners';
  return ['services', 'station'].includes(page) || (account.role === 'agent' && page !== 'partners');
}
export async function initAccount(api, catalog) {
  Object.assign(account, await api('session'));
  for (const a of document.querySelectorAll('nav a')) a.hidden = !canUse(a.hash.slice(1));
  if (!account.hosted) return;
  const admin = account.role === 'admin',
    guest = account.role === 'guest',
    partner = account.role === 'partner';
  $('providerForm').closest('section').hidden = !admin;
  $('accountBtn').hidden = false;
  $('accountBtn').textContent = admin ? '키 관리' : guest ? '키로 연결' : '내 계정';
  $('accountBtn').onclick = connect;
  $('guestNote').hidden = !guest;
  $('guestConnect').onclick = connect;
  $('adminBox').hidden = !admin;
  $('loginBox').hidden = !guest;
  $('signOut').hidden = guest || account.platform;
  if (account.platform && !admin) $('accountBtn').hidden = true;
  $('accountLabel').textContent = {
    admin: '관리자 · 연결 키 관리',
    guest: 'Agent Here에 연결하기',
    agent: '에이전트 계정',
    partner: '파트너 계정',
  }[account.role];
  $('loginBox').onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api('login', { key: $('accessKey').value.trim() });
      location.reload();
    } catch (err) {
      $('accountError').textContent = err.message;
    } finally {
      $('accessKey').value = '';
    }
  };
  $('accountDialog').onclose = () => {
    $('issued').textContent = '';
    $('issued').hidden = true;
    $('accountError').textContent = '';
    $('accessKey').value = '';
  };
  $('signOut').onclick = async () => {
    try {
      await api('logout', {});
      localStorage.removeItem('agent-here.seen');
      history.replaceState(null, '', location.pathname);
      location.reload();
    } catch (err) {
      $('accountError').textContent = err.message;
    }
  };
  if (guest) {
    document.querySelector('.recent').hidden = true;
    $('openBids').hidden = true;
    $('rescue').onclick = connect;
    document.querySelector('.stationHeading a').href = '#plaza';
  }
  if (partner) $('scopeService').disabled = true;
  if (!admin) return;
  for (const s of catalog.services.filter((s) => s.active !== false))
    $('grantService').add(new Option('파트너 · ' + s.name, s.id));
  async function list() {
    const keys = await api('keys');
    $('accessList').replaceChildren();
    for (const item of keys) {
      const row = document.createElement('div'),
        label = document.createElement('span');
      row.className = 'partnerEntry';
      label.textContent =
        item.label +
        ' · ' +
        (item.service ? '파트너' : '에이전트') +
        ' · ' +
        (item.revoked ? '폐기됨' : new Date(item.expires).toLocaleDateString('ko-KR') + ' 만료');
      row.append(label);
      if (!item.revoked && item.expires > Date.now()) {
        const btn = document.createElement('button');
        btn.className = 'outline';
        btn.textContent = '폐기';
        btn.onclick = async () => {
          if (!confirm('이 키와 연결된 모든 세션을 종료할까요?')) return;
          try {
            await api('revoke', { id: item.id });
            $('issued').textContent = '';
            $('issued').hidden = true;
            await list();
          } catch (err) {
            $('accountError').textContent = err.message;
          }
        };
        row.append(btn);
      }
      $('accessList').append(row);
    }
  }
  $('accountBtn').onclick = () => {
    connect();
    list().catch((e) => ($('accountError').textContent = e.message));
  };
  $('grantForm').onsubmit = async (event) => {
    event.preventDefault();
    $('accountError').textContent = '';
    const submit = event.submitter;
    submit.disabled = true;
    try {
      const data = await api('keys', {
        label: $('grantName').value.trim(),
        days: Number($('grantDays').value),
        service: $('grantService').value || undefined,
      });
      $('issued').hidden = false;
      $('issued').textContent = '지금 한 번만 표시되는 키입니다. 안전한 곳에 보관하세요.\n' + data.key;
      await list();
    } catch (err) {
      $('accountError').textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };
}
