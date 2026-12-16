<!--
  定位请求卡片（content block: location_request）
  - 显示后端给出的定位原因（reason）与按钮文字（label），purpose 决定点击后随消息发送的文案
  - 仅在用户主动点击后才提交定位，不收到内容块就自动定位
  - 提交的坐标是写死的沧州市区默认位置（见 defaultLocation）：页面跑在 HTTP 非安全上下文，
    浏览器精确定位被硬策略拒绝、高德 IP 降级也不可用，真实定位在当前部署环境不可达；
    上 HTTPS 后把 onLocate 换回 utils/amap.js 的 locateWithAmap 即可，本卡片其余逻辑不变
  - 不想用默认位置时，忽略本卡片直接在输入框敲地点名称发送
-->
<template>
	<view class="loc-card">
		<view class="loc-icon-wrap">
			<el-icon class="loc-icon"><LocationFilled /></el-icon>
		</view>
		<view class="loc-body">
			<text class="loc-reason">{{ block.reason || '需要你的位置' }}</text>
			<text v-if="submitted" class="loc-done">{{ submittedText }}</text>
			<view
				class="loc-btn"
				:class="{ disabled: disabled || submitted }"
				@click="onLocate"
			>
				<text class="loc-btn-text">{{ block.label || '使用当前位置' }}</text>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref } from 'vue'
import { LocationFilled } from '@element-plus/icons-vue'
import { locationReplyText } from '../../services/chatStore.js'

const props = defineProps({
	/** location_request 内容块 */
	block: { type: Object, required: true },
	/** 当前运行仍在进行时禁止点击（须等待运行进入终态后再提交） */
	disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['submit'])

/** 已提交过：按钮置灰并展示完成文案（协议不允许并行运行，一张卡片只提交一次） */
const submitted = ref(false)
const submittedText = '已使用默认位置（沧州市区）提交'

/** 默认位置（沧州市区坐标，便于演示周边查询/导航）；
 *  协议要求 capturedAt 必填且带时区，用提交时刻生成 */
function defaultLocation() {
	return {
		longitude: 116.858,
		latitude: 38.303,
		coordinateSystem: 'GCJ-02',
		capturedAt: new Date().toISOString()
	}
}

function onLocate() {
	if (props.disabled || submitted.value) return
	submitted.value = true
	emit('submit', locationReplyText(props.block.purpose), defaultLocation())
}
</script>

<style lang="scss" scoped>
.loc-card {
	display: flex;
	align-items: flex-start;
	gap: 18rpx;
	padding: 22rpx 24rpx;
	background: #ffffff;
	border: 2rpx solid #E3E6EA;
	border-radius: 20rpx;
	margin: 12rpx 0;
}

.loc-icon-wrap {
	width: 64rpx;
	height: 64rpx;
	border-radius: 50%;
	background: #F0F5FF;
	display: flex;
	align-items: center;
	justify-content: center;
	flex-shrink: 0;
}

.loc-icon {
	/* el-icon 尺寸跟随 font-size，图标靠 fill:currentColor 继承这里的红 */
	font-size: 44rpx;
	color: #F53F3F;
}

.loc-body {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	align-items: flex-start;
}

.loc-reason {
	font-size: 26rpx;
	color: #363B45;
	line-height: 1.6;
	word-break: break-all;
}

.loc-done {
	margin-top: 8rpx;
	font-size: 22rpx;
	color: #86909C;
}

.loc-btn {
	margin-top: 16rpx;
	padding: 0 32rpx;
	height: 64rpx;
	border-radius: 32rpx;
	background: linear-gradient(135deg, #4C6FFF, #2E4FD8);
	display: flex;
	align-items: center;
	transition: transform 0.12s ease, opacity 0.12s ease;
}

.loc-btn:active {
	transform: scale(0.96);
	opacity: 0.88;
}

.loc-btn.disabled {
	opacity: 0.45;
}

.loc-btn-text {
	color: #ffffff;
	font-size: 24rpx;
	font-weight: 500;
}
</style>
