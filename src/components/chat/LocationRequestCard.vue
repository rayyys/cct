<!--
  定位请求卡片（content block: location_request）
  - 显示后端给出的定位原因（reason）与按钮文字（label），purpose 决定点击后随消息发送的文案
  - 点主按钮 → 定位，状态机：
      idle → locating（防连点）→ submitted（成功，锁卡）
                          └──→ failed（主按钮永久置灰，不允许重复点击，emit failed 通知外层）
                               → 降级快捷胶囊由 MessageItem 渲染在回答卡片外侧下方，
                                 点击时回调本组件 submitFallback()，显式点击后才降级提交
  - 主链路：进站点时已向用户申请过定位权限（见 pages/chat/index.vue 的 bootstrapLocation），
    这里点击只是调 refreshLocation() 强制补采一次新坐标（绕过缓存，capturedAt 为新的采集时刻），
    通常不再弹框，所以比旧版“点下去才开始定位”快很多；
    采集链内部为浏览器定位 → 高德 IP 定位（城市级），两者都失败（无网/key 失效/额度用尽）
    才落到降级分支，携带沧州默认坐标（见 defaultLocation）
    保证用户至少能完成一次提交；消息原文写明「沧州市」，对用户与 Agent 都透明
-->
<template>
	<view class="loc-card">
		<view class="loc-icon-wrap">
			<el-icon class="loc-icon"><LocationFilled /></el-icon>
		</view>
		<view class="loc-body">
			<text class="loc-reason">{{ block.reason || '需要你的位置' }}</text>
			<text v-if="phase === 'submitted'" class="loc-done">{{ submittedText }}</text>
			<text v-else-if="phase === 'failed'" class="loc-fail">无法获取大致位置，可降级使用沧州市坐标继续</text>
			<view
				class="loc-btn"
				:class="{ disabled: primaryDisabled }"
				@click="onLocate"
			>
				<text class="loc-btn-text">{{ primaryText }}</text>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref, computed } from 'vue'
import { LocationFilled } from '@element-plus/icons-vue'
import { locationReplyText, locationFallbackText } from '../../services/chatStore.js'
import { refreshLocation } from '../../services/userLocation.js'

const props = defineProps({
	/** location_request 内容块 */
	block: { type: Object, required: true },
	/** 当前运行仍在进行时禁止点击（须等待运行进入终态后再提交） */
	disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['submit', 'failed'])

/**
 * 卡片状态机：idle 可点 → locating 定位中（不可重复点）
 * → failed 失败（主按钮永久置灰，展示降级次按钮）→ submitted 已提交锁卡
 */
const phase = ref('idle')
/** 区分提交后完成文案：IP 定位成功（带城市名） / 沧州降级 */
const usedFallback = ref(false)
/** IP 定位成功时回填到的城市名，拼接完成提示 */
const detectedCity = ref('')

const primaryDisabled = computed(() => props.disabled || phase.value !== 'idle')
const primaryText = computed(() =>
	phase.value === 'locating' ? '定位中…' : (props.block.label || '使用当前位置')
)
const fallbackText = computed(() => locationFallbackText(props.block.purpose))
const submittedText = computed(() => {
	if (usedFallback.value) return '已使用沧州市位置坐标提交'
	return detectedCity.value ? `已定位到：${detectedCity.value}` : '已使用当前位置提交'
})

// 降级胶囊渲染在卡片外部（MessageItem），文案与提交动作从这里取/回调
defineExpose({ fallbackText, submitFallback })

// 降级用沧州默认坐标（便于演示周边查询/导航）；
// 协议要求 capturedAt 必填且带时区，用点击降级按钮的实际时刻生成；
// 这份假坐标只随本条消息提交，不写回 userLocation 缓存，以免后续轮次把它当真实位置
function defaultLocation() {
	return {
		longitude: 116.858,
		latitude: 38.303,
		coordinateSystem: 'GCJ-02',
		capturedAt: new Date().toISOString()
	}
}

async function onLocate() {
	if (primaryDisabled.value) return
	phase.value = 'locating'
	try {
		// 后端下发定位请求就是嫌现有坐标旧，这里必须强制重采而不是复用缓存；
		// approximate/city/province 等多余字段由 useChatSession.send 按协议裁回 4 个必填字段
		const loc = await refreshLocation()
		usedFallback.value = false
		detectedCity.value = loc.city || ''
		phase.value = 'submitted'
		emit('submit', locationReplyText(props.block.purpose), loc)
	} catch (e) {
		// 采集失败即锁死主按钮（不允许重复点击），通知外层在卡片外展示降级胶囊
		phase.value = 'failed'
		emit('failed', props.block)
	}
}

/** 由 MessageItem 的降级胶囊点击回调：提交沧州坐标并锁卡 */
function submitFallback() {
	if (phase.value !== 'failed') return
	usedFallback.value = true
	phase.value = 'submitted'
	emit('submit', locationFallbackText(props.block.purpose), defaultLocation())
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
	font-size: var(--fs-icon, 44rpx);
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
	font-size: var(--fs-subtitle, 30rpx);
	color: #363B45;
	line-height: 1.6;
	word-break: break-all;
}

.loc-done {
	margin-top: 8rpx;
	font-size: var(--fs-aux, 24rpx);
	color: #86909C;
}

/* 定位失败说明：与完成文案同构的灰字行，不用报错红（降级是预期路径而非异常） */
.loc-fail {
	margin-top: 8rpx;
	font-size: var(--fs-aux, 24rpx);
	color: #86909C;
}

.loc-btn {
	margin-top: 16rpx;
	padding: 0 32rpx;
	height: 64rpx;
	border-radius: 32rpx;
	/* 与用户气泡、发送按钮同一主蓝，不再用渐变 */
	background: #0265FE;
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
	font-size: var(--fs-control, 28rpx);
	font-weight: 500;
}
</style>
