/**
 * 字号档位系统（单一数据源）
 * ---------------------------------------------------------------------------
 * 目标：把散落在各组件 <style> 里的 font-size 收拢成语义令牌，用「档位」统一控制，
 * 代码内部只需改 FONT_TIER 一个常量即可在 normal / large 之间切换（改后重新构建生效）。
 *
 * 实现方式：
 * - 本模块是唯一真源，定义每个令牌在两个档位下的 rpx 值。
 * - 应用启动时 applyFontVars() 把当前档位的令牌写成 :root 上的 CSS 变量
 *   --fs-<name>，各组件 <style> 里用 font-size: var(--fs-body) 引用。
 *   值经 uni.upx2px 换算为 px，与框架 rpx 同一套规则；监听 resize 重算，避免宽屏/旋转后失配。
 * - MarkdownBlock 的 mp-html tag-style 需要内联像素串，走 fsPx() 直接取同一令牌，
 *   保证内联样式与样式表字号同源同步。
 *
 * 注意：CSS 变量在 <style> 里都带 normal 档 rpx 兜底（var(--fs-body, 32rpx)），
 * 即便 applyFontVars 尚未执行或某环境不支持，也能回落到正常档，不会丢字号。
 */

/** 当前档位：'normal' | 'large'。改这里切换全局字号档，然后重新构建。 */
// export const FONT_TIER = 'normal'
export const FONT_TIER = 'large'

/**
 * 令牌 → 各档位 rpx 值。
 * 语义（normal 档即豆包对齐后的现状值）：
 *   micro    最小字（导航卡跳转提示/预估小字）20
 *   mini     终态取消小字        22
 *   aux      辅助/状态/标签小字   24
 *   tip      终态提示正文        26
 *   control  按钮/胶囊/输入提示/表格代码 28
 *   subtitle 定位说明/示例卡标签  30
 *   body     正文（用户气泡、Markdown 段落、输入框）32
 *   heading  标题（Markdown h3、顶栏标题）36
 *   display  欢迎大标题          40
 *   icon     文字型图标（定位/示例卡）44
 *   iconBtn  发送按钮图标        36
 */
const TOKENS = {
  normal: {
    micro: 20,
    mini: 22,
    aux: 24,
    tip: 26,
    control: 28,
    subtitle: 30,
    body: 32,
    heading: 36,
    display: 40,
    icon: 44,
    iconBtn: 36
  },
  large: {
    micro: 23,
    mini: 25,
    aux: 27,
    tip: 29,
    control: 31,
    subtitle: 34,
    body: 36,
    heading: 40,
    display: 45,
    icon: 48,
    iconBtn: 40
  }
}

/** 取当前档位下某令牌的 rpx 数值 */
export function fsRpx(name) {
  const tier = TOKENS[FONT_TIER] || TOKENS.normal
  return tier[name]
}

/** 取某令牌换算后的像素串，如 "16px"（供内联样式使用，如 mp-html tag-style） */
export function fsPx(name) {
  return `${uni.upx2px(fsRpx(name))}px`
}

/** 把当前档位的全部令牌写入 :root CSS 变量（--fs-<name>） */
export function applyFontVars() {
  if (typeof document === 'undefined') return
  const tier = TOKENS[FONT_TIER] || TOKENS.normal
  const root = document.documentElement
  Object.keys(tier).forEach(name => {
    root.style.setProperty(`--fs-${name}`, `${uni.upx2px(tier[name])}px`)
  })
}
