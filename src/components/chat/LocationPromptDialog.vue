<!--
  定位授权引导层（页面级弹窗，不隶属任何一套模板，手机端与 PC 端共用）
  ---------------------------------------------------------------------------
  为什么需要它：浏览器原生授权框只在系统权限为 prompt 时出现，用户只要点过一次「允许」，
  之后永远静默返回坐标，前端没有任何 API 能把原生框再弹出来。需求要求「进网站能看到一次
  明确的位置申请」，这一步只能由应用自己的弹窗承担；用户点「使用我的位置」之后再走真实
  采集——权限未定时此刻才会叠上浏览器原生框，已授权则直接静默拿到坐标。

  刻意不模仿浏览器原生框的样式：这是一张应用自己的卡片，讲清用途、给两个明确按钮，
  用户点的是给我们应用的授权，不是冒充系统的授权。
-->
<template>
	<view v-if="visible" class="lp-mask" @click="emit('decline')">
		<view class="lp-card" @click.stop>
			<view class="lp-icon">
				<el-icon class="lp-icon-el"><LocationFilled /></el-icon>
			</view>
			<text class="lp-title">{{ title }}</text>
			<text class="lp-desc">{{ desc }}</text>

			<!-- 上一次采集的结果直接摊在这里：失败原因和怎么恢复只在弹窗里说得清 -->
			<view v-if="hint" class="lp-hint">
				<text class="lp-hint-text">{{ hint }}</text>
			</view>

			<view class="lp-actions">
				<view class="lp-btn ghost" @click="emit('decline')">取消</view>
				<view class="lp-btn primary" :class="{ disabled: busy }" @click="onGrant">
					<text v-if="busy" class="lp-spin"></text>
					<text>{{ primaryText }}</text>
				</view>
			</view>

			<!-- 需要脚注时再打开（文案要跟实际行为一致：位置现在持久在 localStorage，不是关掉即清）：
			<text class="lp-foot">位置仅用于就近推荐与路线规划，保存在本机浏览器里，可随时清除。</text> -->
		</view>
	</view>
</template>

<script setup>
import { computed } from 'vue'
import { LocationFilled } from '@element-plus/icons-vue'

const props = defineProps({
	visible: { type: Boolean, default: false },
	/** entry：首次进站点自动弹；relocate：用户点顶栏定位胶囊后弹（按钮走强制重采） */
	mode: { type: String, default: 'entry' },
	/** userLocation 的状态快照，用于展示「定位中」与失败提示 */
	status: { type: String, default: 'idle' },
	error: { type: String, default: '' }
})

const emit = defineEmits(['grant', 'decline'])

const busy = computed(() => props.status === 'locating')
const isRelocate = computed(() => props.mode === 'relocate')

const title = computed(() => (isRelocate.value ? '重新获取当前位置' : '使用你的位置'))
// 两种场景用同一句说明（按你改的口径保留）：不随 mode 变，就不再是个 computed
const desc = '需要你的位置来推荐附近充电站、规划路线。'
const primaryText = computed(() => {
	if (busy.value) return '定位中…'
	return isRelocate.value ? '重新定位' : '使用我的位置'
})
const hint = computed(() => {
	if (props.status === 'denied') {
		return '浏览器未授予定位权限：点地址栏左侧的图标 → 网站设置 → 位置 → 允许，再试一次。也可以先用城市级位置。'
	}
	if (props.status === 'failed') {
		return `上次采集失败：${props.error || '设备未返回位置'}。请确认系统定位已开启后重试。`
	}
	return ''
})

function onGrant() {
	// 采集在途时不重复触发，否则会把浏览器定位请求叠成一串
	if (busy.value) return
	emit('grant')
}
</script>

<style lang="scss" scoped>
.lp-mask {
	position: fixed;
	top: 0;
	right: 0;
	bottom: 0;
	left: 0;
	/* 顶栏与输入胶囊都是 z-index:10；消息区自成层叠上下文（z-index:0），
	   所以高德地图内部再高的层级也透不到这层遮罩之上 */
	z-index: 100;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 0 48rpx;
	background: rgba(31, 45, 61, 0.45);
}

.lp-card {
	box-sizing: border-box;
	width: 620rpx;
	max-width: 100%;
	padding: 44rpx 40rpx 36rpx;
	border-radius: 28rpx;
	background: #ffffff;
	box-shadow: 0 16rpx 48rpx rgba(31, 45, 61, 0.18);
	display: flex;
	flex-direction: column;
	align-items: center;
}

.lp-icon {
	width: 96rpx;
	height: 96rpx;
	border-radius: 50%;
	background: #FDECEC;
	display: flex;
	align-items: center;
	justify-content: center;
}

.lp-icon-el {
	font-size: 52rpx;
	color: #F53F3F;
}

.lp-title {
	margin-top: 24rpx;
	font-size: 34rpx;
	font-weight: 600;
	color: #1D2129;
	text-align: center;
}

.lp-desc {
	margin-top: 14rpx;
	font-size: 26rpx;
	line-height: 1.6;
	color: #4E5969;
	text-align: center;
}

.lp-hint {
	margin-top: 22rpx;
	padding: 18rpx 20rpx;
	border-radius: 16rpx;
	background: #FFF7E8;
	width: 100%;
	box-sizing: border-box;
}

.lp-hint-text {
	font-size: 24rpx;
	line-height: 1.6;
	color: #A95E00;
}

.lp-actions {
	margin-top: 34rpx;
	width: 100%;
	display: flex;
	gap: 20rpx;
}

.lp-btn {
	flex: 1;
	height: 76rpx;
	border-radius: 38rpx;
	display: flex;
	align-items: center;
	justify-content: center;
	font-size: 28rpx;
}

.lp-btn.ghost {
	background: #ffffff;
	border: 2rpx solid #E3E6EA;
	color: #4E5969;
}

.lp-btn.primary {
	/* 与发送按钮、定位卡片提交按钮同一主蓝 */
	background: #0265FE;
	color: #ffffff;
}

.lp-btn.primary.disabled {
	opacity: 0.6;
	cursor: default;
}

/* 采集在途的转圈：只画一圈 CSS，不依赖外部图标库的 is-loading 动画（项目只按需引了图标） */
.lp-spin {
	box-sizing: border-box;
	width: 26rpx;
	height: 26rpx;
	margin-right: 12rpx;
	border-radius: 50%;
	border: 4rpx solid rgba(255, 255, 255, 0.4);
	border-top-color: #ffffff;
	animation: lp-spin 0.8s linear infinite;
}

@keyframes lp-spin {
	to {
		transform: rotate(360deg);
	}
}

.lp-btn:active {
	opacity: 0.85;
}

.lp-foot {
	margin-top: 24rpx;
	font-size: 22rpx;
	line-height: 1.6;
	color: #86909C;
	text-align: center;
}
</style>
