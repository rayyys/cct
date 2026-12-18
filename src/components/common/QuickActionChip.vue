<!--
  快捷操作胶囊（聊天流内嵌的胶囊形快捷按钮，统一外观与交互）
  - 外观定稿沿用了回复卡下方「导航建议胶囊」的规格：白底、2rpx #E3E6EA 灰边框、
    黑字 25rpx、圆角 20rpx（与回答卡片一致），按压 scale(0.96)+降透明度
  - 当前两处消费方：
      1. MessageItem：周边充电站搜索完成后的「好的，帮我导航到最近的充电站」
      2. LocationRequestCard：真实定位失败后的「使用沧州市的位置坐标…」降级提交
  - 未来的特殊处理（触发条件约束、防连点节流、置灰规则、埋点等）统一加在本组件，
    调用方只负责传文案/状态与处理 click，不再各自复制样式
-->
<template>
	<view class="quick-chip" :class="{ disabled }" @click="onClick">
		<text class="quick-chip-text">{{ text }}</text>
	</view>
</template>

<script setup>
const props = defineProps({
	/** 胶囊文字（同时就是点击后要发送的消息原文，由调用方决定） */
	text: { type: String, required: true },
	/** 置灰且不再派发 click */
	disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['click'])

function onClick() {
	if (props.disabled) return
	emit('click')
}
</script>

<style lang="scss" scoped>
.quick-chip {
	display: inline-flex;
	align-items: center;
	padding: 16rpx 24rpx;
	border-radius: 20rpx;
	background: #ffffff;
	border: 2rpx solid #E3E6EA;
	transition: transform 0.12s ease, opacity 0.12s ease;
}

.quick-chip:active {
	transform: scale(0.96);
	opacity: 0.8;
}

.quick-chip.disabled {
	opacity: 0.45;
}

.quick-chip-text {
	font-size: var(--fs-control, 28rpx);
	color: #1D2129;
}
</style>
