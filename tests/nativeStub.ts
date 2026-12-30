// 纯业务测试不加载设备运行时；任何未显式模拟的原生调用都应失败。
export const host = { call: async () => { throw Error('需要 Android 宿主'); } };
