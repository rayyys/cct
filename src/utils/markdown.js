/**
 * Markdown 渲染器配置（markdown-it）
 * - 禁用内联 HTML（html: false），不执行脚本
 * - 启用 markdown-it-cjk-friendly：CommonMark 的左右定界符规则下，
 *   `**…）**中文` 这类闭合 `**` 前为中文标点、后紧跟汉字的写法不满足 right-flanking 条件，
 *   会整对原样输出星号；插件放宽 CJK 场景下的判定，使其正常解析为 <strong>
 */
import MarkdownIt from 'markdown-it'
import cjkFriendly from 'markdown-it-cjk-friendly'

export function createMarkdown() {
	const md = new MarkdownIt({
		html: false,
		linkify: true,
		breaks: true
	}).use(cjkFriendly)

	/** 表格外包一层滚动容器：宽表格单独横向滚动，不影响文本换行与窄表格撑满行为；
	 *  markdown-it v15 块级标签默认无规则，用 renderToken 输出原生 <table> 标签 */
	md.renderer.rules.table_open = (tokens, idx, options, env, self) =>
		`<div class="md-table-wrap">` + self.renderToken(tokens, idx, options)
	md.renderer.rules.table_close = (tokens, idx, options, env, self) =>
		self.renderToken(tokens, idx, options) + `</div>`

	return md
}
