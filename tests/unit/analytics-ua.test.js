import { describe, it, expect } from 'vitest';
import { isBot, parseUA } from '../../functions/_utils/analytics.js';

const UA = {
  wechatIOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.44(0x28002c33) NetType/WIFI Language/zh_CN',
  wechatAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UD1A.230803.022; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.43 Mobile Safari/537.36 MicroMessenger/8.0.47.2560(0x28002F3D) NetType/WIFI Language/zh_CN ABI/arm64',
  wxwork: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.44 wxwork/4.1.2 NetType/WIFI Language/zh_CN',
  qqInner: 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; M2012K11AC Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.0.0 Mobile Safari/537.36 QQ/8.9.68.12345',
  qqBrowser: 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; M2012K11AC Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.5481.65 MQQBrowser/18.2 Mobile Safari/537.36 QQBrowser/18.2.5676.1942',
  weibo: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Weibo (iPhone14,5__weibo__15.1.0__iphone__os17.2)',
  dingtalk: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 DingTalk/7.0.20 NetType/WIFI Language/zh-CN',
  feishuLark: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Lark/6.12.5 Chrome/108.0.5359.179 Electron/22.3.2 Safari/537.36',
  feishuApp: 'Mozilla/5.0 (Linux; Android 13; M2012K11AC) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.0.0 Mobile Safari/537.36 Feishu/6.8.11',
  facebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/458.1.0.45.109;FBBV/623499842;FBDV/iPhone16,2;FBSN/iOS;FBSV/17.2;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5;FBRV/623543503]',
  instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 312.0.0.34.108 (iPhone14,5; iOS 17_2; en_US; en-US; scale=3.00; 1170x2532; 532742987; IABMV/1)',
  line: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/13.5.0',
  harmony: 'Mozilla/5.0 (Phone; OpenHarmony 4.1) AppleWebKit/537.36 (KHTML, like Gecko) ArkWeb/4.0 Chrome/114.0.0.0 Mobile Safari/537.36',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
  chromeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
  uc: 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; M2012K11AC Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.0.0 UCBrowser/16.1.2.814 Mobile Safari/537.36',
  quark: 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; M2012K11AC Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.0.0 Quark/7.1.2.629 Mobile Safari/537.36',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
};

describe('isBot', () => {
  it('flags common crawlers and HTTP clients', () => {
    expect(isBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(true);
    expect(isBot('curl/8.4.0')).toBe(true);
    expect(isBot('Wget/1.21')).toBe(true);
    expect(isBot('python-urllib/3.11')).toBe(true);
    expect(isBot('python-requests/2.31')).toBe(true);
    expect(isBot('HeadlessChrome/120.0.0.0')).toBe(true);
    expect(isBot('... Lighthouse ...')).toBe(true);
  });
  it('treats empty UA as bot', () => {
    expect(isBot('')).toBe(true);
    expect(isBot(null)).toBe(true);
    expect(isBot(undefined)).toBe(true);
  });
  it('lets real browsers through', () => {
    expect(isBot(UA.wechatIOS)).toBe(false);
    expect(isBot(UA.chromeWin)).toBe(false);
  });
});

describe('parseUA in_app', () => {
  it('detects wechat vs wxwork', () => {
    expect(parseUA(UA.wechatIOS).in_app).toBe('wechat');
    expect(parseUA(UA.wechatAndroid).in_app).toBe('wechat');
    expect(parseUA(UA.wxwork).in_app).toBe('wxwork');
  });
  it('distinguishes QQ inner from QQ browser', () => {
    expect(parseUA(UA.qqInner).in_app).toBe('qq');
    expect(parseUA(UA.qqBrowser).in_app).toBe('');
    expect(parseUA(UA.qqBrowser).browser).toBe('QQBrowser');
  });
  it('detects weibo / dingtalk / feishu / facebook / instagram / line', () => {
    expect(parseUA(UA.weibo).in_app).toBe('weibo');
    expect(parseUA(UA.dingtalk).in_app).toBe('dingtalk');
    expect(parseUA(UA.feishuLark).in_app).toBe('feishu');
    expect(parseUA(UA.feishuApp).in_app).toBe('feishu');
    expect(parseUA(UA.facebook).in_app).toBe('facebook');
    expect(parseUA(UA.instagram).in_app).toBe('instagram');
    expect(parseUA(UA.line).in_app).toBe('line');
  });
});

describe('parseUA device/os/browser', () => {
  it('classifies mobile / tablet / desktop', () => {
    expect(parseUA(UA.wechatIOS).device).toBe('mobile');
    expect(parseUA(UA.ipad).device).toBe('tablet');
    expect(parseUA(UA.safariMac).device).toBe('desktop');
    expect(parseUA(UA.harmony).device).toBe('mobile');
  });
  it('classifies os including HarmonyOS', () => {
    expect(parseUA(UA.wechatIOS).os).toBe('iOS');
    expect(parseUA(UA.wechatAndroid).os).toBe('Android');
    expect(parseUA(UA.harmony).os).toBe('HarmonyOS');
    expect(parseUA(UA.safariMac).os).toBe('macOS');
    expect(parseUA(UA.chromeWin).os).toBe('Windows');
  });
  it('classifies browser with engine-first ordering', () => {
    expect(parseUA(UA.chromeWin).browser).toBe('Chrome');
    expect(parseUA(UA.safariMac).browser).toBe('Safari');
    expect(parseUA(UA.edge).browser).toBe('Edge');
    expect(parseUA(UA.firefox).browser).toBe('Firefox');
    expect(parseUA(UA.samsung).browser).toBe('Samsung');
    expect(parseUA(UA.uc).browser).toBe('UC');
    expect(parseUA(UA.quark).browser).toBe('Quark');
    // 微信 iOS 的 WKWebView UA 不带 Safari/Chrome 标识，只能归 other
    expect(parseUA(UA.wechatIOS).browser).toBe('other');
    expect(parseUA(UA.wechatAndroid).browser).toBe('Chrome');
  });
});
