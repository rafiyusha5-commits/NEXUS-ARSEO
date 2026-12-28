// A saved calculation is good for its business day only, and the business day is Almaty's (private.business_today()).
// A scenario that would cross midnight there starts just after it instead.
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Almaty', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });

export async function waitForWholeBusinessDay(minutes, { now = () => new Date(), wait = ms => new Promise(done => setTimeout(done, ms)), log = console.log } = {}) {
  const moment = now(), part = Object.fromEntries(clock.formatToParts(moment).map(({ type, value }) => [type, Number(value)]));
  const left = ((24 - part.hour) * 60 - part.minute) * 60_000 - part.second * 1000 - moment.getMilliseconds();
  if (left >= minutes * 60_000) return;
  log(`The business day in Almaty ends in ${Math.ceil(left / 1000)} s: the scenario starts after midnight`);
  await wait(left + 1000);
}
