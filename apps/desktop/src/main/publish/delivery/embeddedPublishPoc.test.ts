import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', async () => ({
  app: { isPackaged: false, getPath: (await import('node:os')).tmpdir },
  BrowserWindow: class {},
  Menu: { buildFromTemplate: vi.fn() },
  dialog: {},
  session: { fromPartition: vi.fn() },
  shell: {},
  WebContentsView: class {},
}));

import { allowedNavigation, currentStatusTitle } from './embeddedPublishPoc';

describe('内嵌发布 PoC 的安全边界', () => {
  it('只放行小红书 https 域名', () => {
    expect(allowedNavigation('https://creator.xiaohongshu.com/publish/publish')).toBe(true);
    expect(allowedNavigation('https://www.xiaohongshu.com/explore')).toBe(true);
    expect(allowedNavigation('https://passport.xiaohongshu.com/login')).toBe(true);
  });

  it('拦截非 https、仿冒域名和外部导航', () => {
    expect(allowedNavigation('http://creator.xiaohongshu.com/publish/publish')).toBe(false);
    expect(allowedNavigation('https://xiaohongshu.com.evil.example/publish')).toBe(false);
    expect(allowedNavigation('https://evil.example/?next=https://xiaohongshu.com')).toBe(false);
    expect(allowedNavigation('file:///etc/passwd')).toBe(false);
    expect(allowedNavigation('javascript:alert(1)')).toBe(false);
    expect(allowedNavigation('not a url')).toBe(false);
  });
});

describe('内嵌发布 PoC 的状态标题', () => {
  it('按页面状态给出可读标题', () => {
    expect(currentStatusTitle('https://creator.xiaohongshu.com/publish/publish', {
      login: true, form: false, upload: false,
    })).toContain('等待扫码登录');
    expect(currentStatusTitle('https://creator.xiaohongshu.com/publish/publish', {
      login: false, form: true, upload: true,
    })).toContain('发布页已就绪');
    expect(currentStatusTitle('https://creator.xiaohongshu.com/publish/publish', {
      login: false, form: false, upload: true,
    })).toContain('上传入口已就绪');
    expect(currentStatusTitle('https://creator.xiaohongshu.com/login', {
      login: false, form: false, upload: false,
    })).toContain('等待登录完成');
    expect(currentStatusTitle('https://creator.xiaohongshu.com/unknown', {
      login: false, form: false, upload: false,
    })).toContain('请检查页面');
  });
});
