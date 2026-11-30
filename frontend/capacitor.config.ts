import type { CapacitorConfig } from '@capacitor/cli'

/**
 * Capacitor 安卓壳配置。
 * 页面打包进 APK（webDir = dist），以 https://localhost 协议从本地加载，不需要任何服务器。
 * 第三方行情请求走 CapacitorHttp（见 src/lib/platform.ts），不受 WebView CORS 限制。
 */
const config: CapacitorConfig = {
  appId: 'com.huizeyu.jijinhelper',
  appName: '基金做T助手',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
  },
}

export default config
