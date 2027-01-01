shader_type spatial;
render_mode cull_disabled;

// Terrain shading, ported from the preview's patched
// MeshStandardMaterial (terrain.js createTerrainMaterial):
// vertex-colour biome base multiplied by procedural detail
// (a base grain map plus a packed surface map whose R/G channels
// carry sand/grass detail, blended by per-vertex surface
// weights delivered in UV), drifting cloud shadows from the
// shared wind-advected field, animated shoreline laps on the
// wet-sand band, and seasonal snow blanketing flat ground above
// the snow line with a cloud-broken edge. Lighting, shadows and
// fog remain the engine's own.

uniform sampler2D detail_map : filter_linear_mipmap, repeat_enable;
uniform sampler2D surface_map : filter_linear_mipmap, repeat_enable;
uniform float detail_world_size = 8.0;
uniform vec2 cloud_offset_m = vec2(0.0, 0.0);
uniform float cloud_darken = 0.0;
uniform float snow_line = 100000.0;
uniform float snow_amount = 0.0;
uniform float sand_time = 0.0;
uniform sampler2D bump_map : filter_linear_mipmap, repeat_enable;
uniform float bump_scale = 0.45;

varying vec3 wp;
varying vec3 wn;
varying vec4 vcol;
varying vec2 wts;

float hash21(vec2 p) {
	vec3 q = vec3(p.xyx) * 0.1031;
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm3(vec2 p) {
	float s = vnoise(p) * 0.55;
	s += vnoise(p * 2.13) * 0.28;
	s += vnoise(p * 4.41) * 0.17;
	return s;
}

void vertex() {
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
	vcol = COLOR;
	wts = UV;
}

void fragment() {
	vec2 duv = wp.xz / detail_world_size;
	vec3 base_detail = texture(detail_map, duv).rgb;
	vec3 surf = texture(surface_map, duv).rgb;
	float sand_w = clamp(wts.x, 0.0, 1.0);
	float grass_w = clamp(wts.y, 0.0, 1.0);
	float biome_w = min(1.0, sand_w + grass_w);
	float grass_mix = grass_w / max(0.0001, sand_w + grass_w);
	vec3 surface_gray = mix(vec3(surf.r), vec3(surf.g), grass_mix);
	// Fade micro-detail with distance so the 8 m tiling never
	// shimmers at the horizon.
	vec3 cam_pos = (INV_VIEW_MATRIX * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
	float dist = length(cam_pos - wp);
	float dfade = 1.0 - smoothstep(350.0, 950.0, dist);
	vec3 detail = mix(vec3(1.0), mix(base_detail, surface_gray, biome_w), dfade);
	vec3 alb = vcol.rgb * detail;

	// Cloud shadows: the shared density field drifts with the
	// wind (offset in metres, advected in world.gd) and dims the
	// ground under the thick parts of the deck.
	float cf = fbm3((wp.xz + cloud_offset_m) * 0.00192);
	alb *= 1.0 - cloud_darken * cf;

	// Animated shoreline: soft laps darken the wet-sand band in
	// travelling pulses as the sea breathes up the beach.
	float shore_band = sand_w
		* (1.0 - smoothstep(0.35, 1.8, wp.y))
		* smoothstep(-1.3, 0.1, wp.y);
	if (shore_band > 0.001) {
		float lap_phase = wp.y * 3.4 - sand_time * 2.1
			+ sin(wp.x * 0.31 + wp.z * 0.23 + sand_time * 0.35) * 1.6;
		float lap = smoothstep(0.55, 1.0, sin(lap_phase) * 0.5 + 0.5);
		float lap2 = smoothstep(0.7, 1.0, sin(lap_phase * 0.37 + 1.7) * 0.5 + 0.5);
		alb *= 1.0 - shore_band * (lap * 0.15 + lap2 * 0.09);
	}

	// Seasonal snow: blankets flat ground above the snow line,
	// the cloud field breaking the edge into drifts.
	// Seasonal snow only in winter: skip its fbm otherwise.
	if (snow_amount > 0.001) {
	float snow_noise = fbm3((wp.xz + cloud_offset_m * 2.0) * 0.0048);
	float snow_mask = snow_amount
		* smoothstep(snow_line - 70.0, snow_line + 70.0, wp.y + (snow_noise - 0.5) * 180.0)
		* smoothstep(0.42, 0.72, wn.y);
	alb = mix(alb, vec3(0.90, 0.93, 0.98), clamp(snow_mask, 0.0, 1.0));
	}

	// Tactile relief: screen-space derivative bump (the
	// preview's technique), faded with distance.
	// Baked bump packs per-biome heights (R rock, G grass,
	// B sand); the procedural fallback is grayscale and
	// blends to itself.
	vec3 bump3 = texture(bump_map, duv).rgb;
	float hgt = mix(bump3.r, mix(bump3.b, bump3.g, grass_mix), biome_w);
	vec2 dHd = vec2(dFdx(hgt), dFdy(hgt)) * bump_scale * dfade;
	vec3 sp = -VERTEX;
	vec3 vSigmaX = dFdx(sp);
	vec3 vSigmaY = dFdy(sp);
	vec3 R1 = cross(vSigmaY, NORMAL);
	vec3 R2 = cross(NORMAL, vSigmaX);
	float fDet = dot(vSigmaX, R1);
	fDet *= FRONT_FACING ? 1.0 : -1.0;
	vec3 vGrad = sign(fDet) * (dHd.x * R1 + dHd.y * R2);
	NORMAL = normalize(abs(fDet) * NORMAL - vGrad);

	ALBEDO = alb;
	ROUGHNESS = 0.92;
	SPECULAR = 0.4;
}
