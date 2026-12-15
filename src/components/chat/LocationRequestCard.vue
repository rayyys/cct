<!--
  定位请求卡片（content block: location_request）
  - 显示后端给出的定位原因与按钮文字
  - 仅在用户主动点击后才申请定位权限（不收到内容块就自动定位）
  - 定位成功后把 GCJ-02 坐标交给页面，待当前运行进入终态后随下一条普通消息提交
  - 点击按钮后不尝试浏览器定位，直接按联调默认位置提交（HTTP+IP 非安全上下文下
    浏览器定位被硬策略拒绝且高德 IP 降级不可用，真实定位在演示环境不可达）
  - 仍可取消或直接输入地点名称发送
-->
<template>
	<view class="loc-card">
		<view class="loc-icon-wrap">
			<el-icon class="loc-icon"><LocationFilled /></el-icon>
		</view>
		<view class="loc-body">
			<text class="loc-reason">{{ block.reason || '需要你的位置' }}</text>
			<text v-if="error" class="loc-error">{{ error }}，也可以直接输入地点名称发送。</text>
			<text v-else-if="submitted" class="loc-done">{{ submittedText }}</text>
			<view
				class="loc-btn"
				:class="{ disabled: disabled || locating || submitted }"
				@click="onLocate"
			>
				<text class="loc-btn-text">{{ locating ? '正在定位…' : (block.label || '使用当前位置') }}</text>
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

const locating = ref(false)
const submitted = ref(false)
const submittedText = ref('')
const error = ref('')

/** 点击「使用当前位置」时直接提交的默认位置（沧州市区坐标，便于演示周边查询/导航）；
 *  协议要求 capturedAt 必填且带时区，用提交时刻生成 */
function fallbackLocation() {
	return {
		longitude: 116.858,
		latitude: 38.303,
		coordinateSystem: 'GCJ-02',
		capturedAt: new Date().toISOString()
	}
}

function onLocate() {
	if (props.disabled || locating.value || submitted.value) return
	locating.value = true
	error.value = ''
	submitted.value = true
	submittedText.value = '已使用默认位置（沧州市区）提交'
	emit('submit', locationReplyText(props.block.purpose), fallbackLocation())
	locating.value = false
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

.loc-error {
	margin-top: 8rpx;
	font-size: 22rpx;
	color: #F53F3F;
	line-height: 1.6;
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
