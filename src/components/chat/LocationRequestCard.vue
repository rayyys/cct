<!--
  定位请求卡片（content block: location_request）
  - 显示后端给出的定位原因与按钮文字
  - 仅在用户主动点击后才申请定位权限（不收到内容块就自动定位）
  - 定位成功后把 GCJ-02 坐标交给页面，待当前运行进入终态后随下一条普通消息提交
  - 拒绝或失败时展示说明，并允许用户直接输入地点名称发送
-->
<template>
	<view class="loc-card">
		<view class="loc-icon-wrap">
			<text class="loc-icon">📍</text>
		</view>
		<view class="loc-body">
			<text class="loc-reason">{{ block.reason || '需要你的位置' }}</text>
			<text v-if="error" class="loc-error">{{ error }}，也可以直接输入地点名称发送。</text>
			<text v-else-if="submitted" class="loc-done">已获取当前位置，正在提交…</text>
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
import { locateWithAmap } from '../../utils/amap.js'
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
const error = ref('')

async function onLocate() {
	if (props.disabled || locating.value || submitted.value) return
	locating.value = true
	error.value = ''
	try {
		const location = await locateWithAmap()
		submitted.value = true
		emit('submit', locationReplyText(props.block.purpose), location)
	} catch (e) {
		error.value = (e && e.message) || '定位失败'
	} finally {
		locating.value = false
	}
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
	font-size: 32rpx;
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
