<script>
// 应用级启动：把字号档位令牌写入 :root CSS 变量，并监听 resize 重算
import { applyFontVars } from './utils/fontScale.js'

export default {
  onLaunch() {
    applyFontVars()
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', applyFontVars)
    }
  }
}
</script>

<style>
/* 界面底色（与 pages.json globalStyle、.chat-page 三处必须一致） */
page,
body {
  background: #ffffff;
}
</style>
