<!--
  路线导航卡片（content block: map_navigation）
  - 页面本地状态 planning / success / failed 与 run.status、工具状态、route_summary.status 分别维护
  - 加载高德 JS SDK，用起终点坐标做驾车规划并沿道路绘制路线
  - 成功后显示前端本次规划的距离与耗时（时间在上、公里数在下，标「预估」）；摘要不可用时仍尝试前端规划
  - 坐标渲染前检查 coordinateSystem，WGS-84 先真实转换为 GCJ-02
  - 点击地图区域跳转高德地图（URI API，手机优先唤起 App）；地图由 SDK 接管点击，故覆盖一层透明点击层
    （点击层上的「在高德地图中导航」提示胶囊当前已注释，只保留点击能力，无可见入口提示）
  - 失败保留起终点、错误提示和重试入口；卸载时销毁地图释放 WebGL 上下文
-->
<template>
	<view class="nav-card">
		<view class="map-wrap">
			<view ref="mapBox" class="map-box"></view>
			<view v-if="status !== 'success'" class="map-overlay" :class="status">
				<text class="overlay-text">{{ overlayText }}</text>
			</view>
			<!-- 透明点击层：地图由高德 SDK 接管，点击会被地图手势吞掉，盖一层整块可点 -->
			<view class="map-jump-mask" @click="openInAmap">
				<!-- 跳转提示胶囊（文字 + 深色背景）按要求暂时注释，点击地图跳转仍生效
				<view class="jump-tip">
					<text class="jump-tip-text">在高德地图中导航 ›</text>
				</view>
				-->
			</view>
		</view>

		<view class="info">
			<view class="route-row">
				<view class="endpoints">
					<view class="ep">
						<view class="ep-dot origin"></view>
						<text class="ep-name">{{ originName }}</text>
					</view>
					<view class="ep">
						<view class="ep-dot dest"></view>
						<text class="ep-name">{{ destName }}</text>
					</view>
				</view>
				<!-- 指标盒：无内边距、整块贴行右下，上行预估时间、下行公里数 -->
				<view v-if="status === 'success'" class="metrics">
					<view class="duration-line">
						<text class="duration">{{ durationText }}</text>
					</view>
					<text class="distance">{{ distanceText }}</text>
				</view>
			</view>

			<view v-if="status === 'failed'" class="fail-row">
				<text class="fail-text">{{ error }}</text>
				<view class="retry-btn" @click="plan">
					<text class="retry-text">重新规划</text>
				</view>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { createRoutePlanner } from '../../utils/amap.js'
import { normalizeToGcj02 } from '../../utils/coordTransform.js'
import { openAmapNavigation } from '../../utils/mapLauncher.js'

const props = defineProps({
	/** map_navigation 内容块 */
	block: { type: Object, required: true }
})

/** 卡片本地状态：规划中 / 成功 / 失败 */
const status = ref('planning')
const error = ref('')
const distanceMeters = ref(0)
const durationSeconds = ref(0)

const mapBox = ref(null)
let planner = null
/** 交给高德 SDK 的真实 <div> 容器（SDK 不接受 uni-view 自定义元素） */
let hostDiv = null
let destroyed = false

const originName = computed(() => (props.block.origin && props.block.origin.name) || '出发点')
const destName = computed(() => (props.block.destination && props.block.destination.name) || '目的地')

const overlayText = computed(() => {
	if (status.value === 'failed') return '路线规划失败'
	return '正在规划路线…'
})

function formatDistance(meters) {
	return meters >= 1000 ? `${(meters / 1000).toFixed(1)} 公里` : `${Math.round(meters)} 米`
}

function formatDuration(seconds) {
	const minutes = Math.max(1, Math.round(seconds / 60))
	if (minutes < 60) return `约 ${minutes} 分钟`
	return `约 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

const distanceText = computed(() => formatDistance(distanceMeters.value))
const durationText = computed(() => formatDuration(durationSeconds.value))

/**
 * 获取地图容器：高德 JS API 2.0 会校验容器必须是真正的 <div>，
 * uni-app H5 的 <view> 渲染为 <uni-view> 自定义元素会被拒绝（Map container div not exist），
 * 因此在 view 内部动态挂一个 div 交给 SDK。
 */
function ensureHostDiv() {
	const host = mapBox.value && (mapBox.value.$el || mapBox.value)
	if (!host || typeof document === 'undefined') throw new Error('地图容器未就绪')
	if (!hostDiv) {
		hostDiv = document.createElement('div')
		hostDiv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;'
		host.appendChild(hostDiv)
	}
	return hostDiv
}

function releasePlanner() {
	if (planner) {
		planner.destroy()
		planner = null
	}
}

async function plan() {
	if (destroyed) return
	status.value = 'planning'
	error.value = ''
	try {
		// 渲染前检查坐标系：WGS-84 需真实转换，不能只改标签
		const origin = normalizeToGcj02(props.block.origin.position)
		const dest = normalizeToGcj02(props.block.destination.position)
		const el = ensureHostDiv()

		releasePlanner()
		const instance = await createRoutePlanner(el, { routing_preference: props.block.routing_preference })
		if (destroyed) {
			instance.destroy()
			return
		}
		planner = instance
		const result = await instance.search(origin, dest)
		if (destroyed) return
		distanceMeters.value = result.distanceMeters
		durationSeconds.value = result.durationSeconds
		status.value = 'success'
	} catch (e) {
		if (destroyed) return
		releasePlanner()
		status.value = 'failed'
		error.value = (e && e.message) || '路线规划失败，请稍后重试'
	}
}

/** 点击地图：起终点转 GCJ-02 后跳高德路线规划（规划失败态也可跳，坐标是后端给的） */
function openInAmap() {
	try {
		const origin = normalizeToGcj02(props.block.origin.position)
		const dest = normalizeToGcj02(props.block.destination.position)
		const ok = openAmapNavigation({
			origin: { lng: origin.lng, lat: origin.lat, name: originName.value },
			destination: { lng: dest.lng, lat: dest.lat, name: destName.value }
		})
		if (!ok) uni.showToast({ title: '当前环境不支持跳转地图', icon: 'none' })
	} catch (e) {
		uni.showToast({ title: (e && e.message) || '坐标不可用，无法跳转', icon: 'none' })
	}
}

onMounted(() => {
	nextTick(plan)
})

onBeforeUnmount(() => {
	destroyed = true
	releasePlanner()
	if (hostDiv) {
		hostDiv.remove()
		hostDiv = null
	}
})
</script>

<style lang="scss" scoped>
.nav-card {
	background: #ffffff;
	border-radius: 20rpx;
	overflow: hidden;
	margin: 12rpx 0;
	box-shadow: 0 4rpx 16rpx rgba(31, 45, 61, 0.08);
}

.map-wrap {
	position: relative;
	width: 100%;
	height: 360rpx;
	background: #E9EEF5;
}

.map-box {
	width: 100%;
	height: 100%;
}

.map-overlay {
	position: absolute;
	left: 0;
	top: 0;
	right: 0;
	bottom: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	background: rgba(233, 238, 245, 0.92);
	pointer-events: none;
}

.map-overlay.failed {
	background: rgba(233, 238, 245, 0.7);
}

.map-jump-mask {
	position: absolute;
	left: 0;
	top: 0;
	right: 0;
	bottom: 0;
	display: flex;
	align-items: flex-end;
	justify-content: flex-end;
	padding: 12rpx;
}

.map-jump-mask:active .jump-tip {
	opacity: 0.75;
}

.jump-tip {
	padding: 8rpx 20rpx;
	border-radius: 24rpx;
	background: rgba(29, 33, 41, 0.62);
	transition: opacity 0.12s ease;
	/* 胶囊内文字水平/垂直居中，避免默认基线左对齐造成偏斜 */
	display: flex;
	align-items: center;
	justify-content: center;
}

.jump-tip-text {
	font-size: 20rpx;
	color: #ffffff;
	line-height: 1;
	text-align: center;
	white-space: nowrap;
}

.overlay-text {
	font-size: 24rpx;
	color: #4E5969;
}

.info {
	padding: 22rpx 24rpx;
}

.route-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 20rpx;
}

.endpoints {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 10rpx;
}

.ep {
	display: flex;
	align-items: center;
	gap: 14rpx;
	min-width: 0;
}

.ep-dot {
	width: 16rpx;
	height: 16rpx;
	border-radius: 50%;
	flex-shrink: 0;
}

.ep-dot.origin {
	background: #02a027;
}

.ep-dot.dest {
	background: #d83333;
}

.ep-name {
	font-size: 26rpx;
	color: #1D2129;
	font-weight: 500;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

/* 指标盒：预估时间在上、公里数在下；无背景色且不留内边距，靠 align-self 贴到行右下 */
.metrics {
	flex-shrink: 0;
	align-self: flex-end;
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	gap: 4rpx;
}

.distance {
	font-size: 32rpx;
	font-weight: 600;
	color: #1D2129;
	line-height: 1.3;
}

.duration-line {
	display: flex;
	align-items: baseline;
	gap: 8rpx;
}

.duration {
	font-size: 24rpx;
	color: #4E5969;
	line-height: 1.3;
}

.est {
	font-size: 20rpx;
	color: #A8AEB8;
}

.fail-row {
	margin-top: 16rpx;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16rpx;
}

.fail-text {
	flex: 1;
	min-width: 0;
	font-size: 22rpx;
	color: #F53F3F;
	line-height: 1.6;
	word-break: break-all;
}

.retry-btn {
	flex-shrink: 0;
	padding: 0 26rpx;
	height: 56rpx;
	border-radius: 28rpx;
	background: #F2F3F5;
	display: flex;
	align-items: center;
}

.retry-btn:active {
	background: #E5E6EB;
}

.retry-text {
	font-size: 22rpx;
	color: #4E5969;
}
</style>
