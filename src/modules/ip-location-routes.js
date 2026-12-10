// Page coverage follows BiliReveal 2.4.0.
const IP_LOCATION_LOCALES = ['zh-Hans', 'zh-Hant', 'en', 'ja', 'th', 'ar', 'pt', 'es', 'id', 'ms', 'ru', 'tr', 'vi'];
const IP_LOCATION_ROUTES = [
  { host: 'www.bilibili.com', prefix: '/video/', localized: true, video: true },
  { host: 'www.bilibili.com', prefix: '/list/', localized: true },
  { host: 'www.bilibili.com', prefix: '/bangumi/play/', localized: true },
  { host: 'www.bilibili.com', prefix: '/v/topic/detail', localized: true },
  { host: 'www.bilibili.com', prefix: '/cheese/play/' },
  { host: 'www.bilibili.com', prefix: '/festival/' },
  { host: 'www.bilibili.com', prefix: '/read/', article: true },
  { host: 'www.bilibili.com', prefix: '/opus/', article: true },
  { host: 'www.bilibili.com', prefix: '/blackboard/feed-topic.html', legacy: 'standard' },
  { host: 'www.bilibili.com', prefix: '/blackboard/', legacy: 'compact', vue: true },
  { host: 'www.bilibili.com', prefix: '/blackroom/ban/', legacy: 'compact' },
  { host: 'manga.bilibili.com', prefix: '/detail/', localized: true },
  { host: 't.bilibili.com', prefix: '/', legacy: 'standard' },
  { host: 'space.bilibili.com', prefix: '/' },
  { host: 'live.bilibili.com', prefix: '/' },
];

export function getIpLocationRoute(host, pathname) {
  const locale = pathname.split('/')[1];
  const localPath = IP_LOCATION_LOCALES.includes(locale) ? pathname.slice(locale.length + 1) || '/' : pathname;
  return IP_LOCATION_ROUTES.find(route =>
    route.host === host && (route.localized ? localPath : pathname).startsWith(route.prefix)
  );
}

export function getIpLocationMatches() {
  const patterns = IP_LOCATION_ROUTES.flatMap(({ host, prefix, localized, video }) => {
    const scheme = host === 'space.bilibili.com' || video ? '*' : 'https';
    const base = `${scheme}://${host}${prefix}*`;
    const translations = localized
      ? IP_LOCATION_LOCALES.map(locale => `https://${host}/${locale}${prefix}*`)
      : [];
    return [base, ...translations];
  });
  // The generic blackboard match already includes its legacy feed-topic page.
  return patterns.filter(pattern => pattern !== 'https://www.bilibili.com/blackboard/feed-topic.html*');
}

export function getBsmVideoPath(host, pathname) {
  const route = getIpLocationRoute(host, pathname);
  if (!route?.video) return '';
  return pathname.slice(pathname.indexOf(route.prefix));
}
