import { createSSRApp } from 'vue'
import { ElIcon } from 'element-plus'
// 只引 icon 一个组件的样式（含其依赖的 :root 变量），不引 element-plus/dist/index.css
// 全量样式会带进所有组件的 CSS 并与 uni-app 的基础样式打架
import 'element-plus/es/components/icon/style/css'
import App from './App.vue'

export function createApp() {
  const app = createSSRApp(App)
  // el-icon 全局注册；具体图标（如 LocationFilled）在各组件内按需 import
  app.component('el-icon', ElIcon)
  return { app }
}
