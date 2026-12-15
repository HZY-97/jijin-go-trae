import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vitest/config'

/**
 * 单元测试配置。
 *
 * 与 vite.config.ts 分开：单元测试不发真实网络请求（数据源被 mock 掉），
 * 也不需要 /ext 代理。冒烟测试（scripts/smoke.ts）才是跑真实网络的那一层。
 */
export default defineConfig({
  // vite 8 用的是 rolldown 的插件类型，vitest 自带的 vite 还是 rollup 的 —— 这里做一次转换
  plugins: [vue() as unknown as Plugin],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
      include: ['src/lib/**/*.ts', 'src/data/**/*.ts'],
      exclude: ['src/lib/datasources/index.ts'],
    },
  },
})
