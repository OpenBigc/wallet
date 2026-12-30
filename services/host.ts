import { host } from 'nsh';

/** Android 端按模块及方法名注册。模型识别与文件选择可能超过默认的 30 秒。 */
export function nativeModule<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get(_, key) {
      if (typeof key === 'string' && key !== 'then') return (data = {}) => host.call(`${name}.${key}`, data, { timeout: 0 });
    },
  });
}

export const android = <T>(action: string, data?: string) => host.call<T>(`Android.${action}`, data, { timeout: 0 });
export const confirm = (text: string) => android<boolean>('confirm', text);
export const toast = (text: string) => host.post('Android.toast', text);
