shader_type spatial;
render_mode blend_mix, cull_disabled, unshaded;

// Endless stylized ocean, ported from the web preview
// (src/world/Ocean.js): a live terrain-height texture around the
// player tints the shallows turquoise (sand shows through), puts
// animated foam on the depth contours at the shoreline, and calms
// the swell near the beach; analytic wind ripples plus a warm sun
// glitter path shade the surface; from underwater the sheet turns
// glassy-transparent (alpha 0.42) like the preview. The mesh follows
// the player (snapped grid in world.gd) while every wave is computed
// from world position, so the surface never swims as it recentres.

uniform vec4 deep_color : source_color = vec4(0.0021, 0.0437, 0.0998, 1.0);
uniform vec4 shallow_color : source_color = vec4(0.0080, 0.2123, 0.3051, 1.0);
uniform vec4 shore_color : source_color = vec4(0.1302, 0.5715, 0.5396, 1.0);
uniform vec4 sky_color : source_color = vec4(0.2748, 0.5583, 0.6448, 1.0);
uniform vec4 zenith_color : source_color = vec4(0.36, 0.51, 0.63, 1.0);
uniform float glitter_amt = 1.0;
uniform vec4 sun_color : source_color = vec4(1.0, 0.7454, 0.3662, 1.0);
uniform vec3 sun_dir = vec3(-0.45, 0.78, 0.35);
uniform sampler2D terrain_height : filter_linear, repeat_disable;
uniform sampler2D water_normal : filter_linear_mipmap, repeat_enable;
uniform float water_normal_enabled = 0.0;
uniform vec2 depth_center = vec2(0.0, 0.0);
uniform float depth_range = 768.0;
uniform float depth_enabled = 0.0;
uniform float wave_amp = 1.0;
uniform float underwater_amt = 0.0;
uniform float day_factor = 1.0;
uniform vec2 wind_dir = vec2(0.865, -0.501);
uniform float wind_speed = 0.5;
uniform float sim_time = 0.0;

varying vec3 world_position;
varying float wave_height_v;

float ground_height(vec2 p) {
	if (depth_enabled < 0.5) {
		return -1000.0;
	}
	vec2 uv = (p - depth_center) / depth_range + 0.5;
	if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
		return -1000.0;
	}
	// Red channel stores height encoded from -50..50 metres.
	return texture(terrain_height, uv).r * 100.0 - 50.0;
}

// Long swells resolved by the mesh (wind direction/speeds mirror the
// preview defaults: wind (0.865,-0.501), speed factor folded in).
float swell(vec2 p, float t) {
	vec2 wd = wind_dir;
	vec2 wp = vec2(-wind_dir.y, wind_dir.x);
	float a = sin(dot(p, wd * 0.053) + t * (0.72 + wind_speed * 0.45)) * 0.42;
	float b = sin(dot(p, wp * 0.062) + t * 0.61) * 0.28;
	float c = sin(dot(p, (wd * 0.8 + wp * 0.6) * 0.088) + t * 1.03) * 0.14;
	float d = sin(dot(p, (wd * 0.6 - wp * 0.8) * 0.144) + t * 1.35) * 0.06;
	return a + b + c + d;
}

void vertex() {
	vec4 wp = MODEL_MATRIX * vec4(VERTEX, 1.0);
	float gh = ground_height(wp.xz);
	float depth = max(0.0, -gh);
	// Waves lose height in shallow water instead of cutting the beach.
	float shore_att = mix(0.06, 1.0, smoothstep(0.0, 4.0, depth));
	float w = swell(wp.xz, sim_time) * shore_att * wave_amp;
	VERTEX.y += w;
	wp.y += w;
	world_position = wp.xyz;
	wave_height_v = w;
}

// Analytic ripple gradient (same wave set as the preview, plus two
// chop terms standing in for its scrolled normal texture).
vec2 ripple_gradient(vec2 p, float t, float detail) {
	vec2 wd = wind_dir;
	vec2 wp = vec2(-wind_dir.y, wind_dir.x);
	vec2 g = vec2(0.0, 0.0);
	vec2 k0 = wd * 0.053;
	vec2 k1 = wp * 0.062;
	vec2 k2 = (wd * 0.8 + wp * 0.6) * 0.088;
	vec2 k3 = (wd * 0.6 - wp * 0.8) * 0.144;
	g += k0 * cos(dot(p, k0) + t * (0.72 + wind_speed * 0.45)) * 0.42;
	g += k1 * cos(dot(p, k1) + t * 0.61) * 0.28;
	g += k2 * cos(dot(p, k2) + t * 1.03) * 0.14;
	g += k3 * cos(dot(p, k3) + t * 1.35) * 0.06;
	vec2 k4 = wd * 0.22;
	vec2 k5 = wp * 0.29;
	float med = 0.25 + detail * 0.75;
	float med_amp = 0.55 + 0.45 * wave_amp;
	g += k4 * cos(dot(p, k4) + t * (1.55 + wind_speed * 0.6)) * 0.045 * med * med_amp;
	g += k5 * cos(dot(p, k5) + t * 1.85) * 0.025 * med * med_amp;
	// Fine chop now comes from the scrolled photo normal
	// layer in fragment() (water_normal), not analytics.
	return g;
}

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

void fragment() {
	float gh = ground_height(world_position.xz);
	float depth = max(0.0, -gh);
	float shallow = 1.0 - smoothstep(0.0, 8.0, depth);
	float shore_att = smoothstep(0.0, 3.0, depth);
	vec3 cam_pos = (INV_VIEW_MATRIX * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
	vec3 view_dir = normalize(cam_pos - world_position);
	float cam_dist = length(cam_pos - world_position);
	float detail = 1.0 - smoothstep(90.0, 1200.0, cam_dist);
	vec2 grad = ripple_gradient(world_position.xz, sim_time, detail);
	grad *= mix(0.35, 1.0, shore_att);

	// Photo micro-chop: two scrolled baked-normal layers,
	// faded with distance like the analytic detail terms.
	if (water_normal_enabled > 0.5) {
		vec2 nuv1 = world_position.xz * 0.045 + wind_dir * sim_time * 0.045;
		vec2 nuv2 = vec2(world_position.x * 0.83 - world_position.z * 0.55,
			world_position.x * 0.55 + world_position.z * 0.83) * 0.11 - wind_dir * sim_time * 0.06;
		vec2 nd1 = texture(water_normal, nuv1).rg * 2.0 - 1.0;
		vec2 nd2 = texture(water_normal, nuv2).rg * 2.0 - 1.0;
		grad += (nd1 + nd2) * 0.12 * detail;
	}
	vec3 n = normalize(vec3(-grad.x * 3.0, 1.0, -grad.y * 3.0));
	if (dot(n, view_dir) < 0.0) {
		n = -n;
	}

	// Medium waves added in the fragment for readable crests/troughs
	// without needing a denser mesh.
	float medium_att = mix(0.20, 1.0, smoothstep(0.0, 4.0, depth));
	float med_amp = 0.55 + 0.45 * wave_amp;
	float wh = wave_height_v
		+ sin(dot(world_position.xz, wind_dir * 0.22) + sim_time * (1.55 + wind_speed * 0.6)) * 0.045 * medium_att * med_amp
		+ sin(dot(world_position.xz, vec2(-wind_dir.y, wind_dir.x) * 0.29) + sim_time * 1.85) * 0.025 * medium_att * med_amp;
	float crest = smoothstep(0.12, 0.58, wh);
	float trough = smoothstep(0.12, 0.58, -wh);
	float cos_t = clamp(dot(n, view_dir), 0.0, 1.0);
	float fresnel = pow(1.0 - cos_t, 3.0);
	float current = 0.5 + 0.5 * sin(
		world_position.x * 0.075 + sin(world_position.z * 0.041 + sim_time * 0.25)
	) * sin(world_position.z * 0.063 - sim_time * 0.18);

	vec3 sd = normalize(sun_dir);
	vec3 col = mix(
		deep_color.rgb,
		shallow_color.rgb,
		clamp(0.20 + crest * 0.38 - trough * 0.16 + fresnel * 0.24 + (current - 0.5) * 0.04, 0.0, 1.0)
	);
	col = mix(col, shore_color.rgb, shallow * 0.32);

	// Sky + sun reflection: the view ray mirrored in the perturbed
	// normal samples the same analytic sky as the dome (horizon ->
	// zenith gradient plus the sun glow), mixed by Schlick fresnel
	// (F0 = 0.02) so grazing angles mirror while looking straight
	// down stays see-through to the body colour. The sun path
	// rides the waves; at night glitter_amt hands the path to
	// the moon.
	vec3 refl_dir = reflect(-view_dir, n);
	float refl_h = clamp(refl_dir.y, 0.0, 1.0);
	vec3 refl_sky = mix(sky_color.rgb, zenith_color.rgb, pow(refl_h, 0.58));
	float refl_sun_dot = max(dot(refl_dir, sd), 0.0);
	refl_sky += sun_color.rgb * (pow(refl_sun_dot, 600.0) * 1.3 + pow(refl_sun_dot, 24.0) * 0.12) * glitter_amt;
	float fres_schlick = 0.02 + 0.98 * pow(1.0 - cos_t, 5.0);
	float refl_amt = fres_schlick * 0.55 * mix(1.0, 0.35, underwater_amt);
	col = mix(col, refl_sky, clamp(refl_amt, 0.0, 1.0));
	float sun_facing = clamp(dot(n, sd), 0.0, 1.0);
	col *= (0.85 + sun_facing * 0.35) * (0.72 + 0.28 * day_factor);

	// Warm sun/moon glitter path: broad sheen plus a tight sparkle
	// core, broken up by animated noise so it dances on the chop.
	vec3 hv = normalize(sd + view_dir);
	float ndh = max(dot(n, hv), 0.0);
	float spec = pow(ndh, 24.0) * 0.30 + pow(ndh, 180.0) * 0.55;
	float sparkle = 0.55 + 0.45 * vnoise(world_position.xz * 0.9 + vec2(sim_time * 0.7, -sim_time * 0.5));
	col += sun_color.rgb * spec * (0.25 + detail * 0.75) * sparkle * 0.7 * glitter_amt;

	// Foam follows moving depth contours, so it gathers along the
	// actual shoreline instead of a regular pattern.
	float foam_noise = vnoise(world_position.xz * 0.11 + vec2(sim_time * 0.05, sim_time * 0.037)) * 0.65
		+ vnoise(world_position.xz * 0.23 + vec2(-sim_time * 0.04, sim_time * 0.06)) * 0.35;
	float foam_depth = 0.85 + 0.35 * sin(
		sim_time * 1.30 + dot(world_position.xz, wind_dir * 0.08 + vec2(-wind_dir.y, wind_dir.x) * 0.05)
	);
	float foam_band = 1.0 - smoothstep(0.0, 0.48, abs(depth - foam_depth));
	float foam_edge = 1.0 - smoothstep(0.0, 2.2, depth);
	float foam_break = smoothstep(
		0.25, 0.70,
		foam_noise + 0.10 * sin(sim_time * 1.70 + dot(world_position.xz, vec2(0.31, 0.27)))
	);
	float foam_wash = (1.0 - smoothstep(0.0, 2.0, depth)) * smoothstep(0.62, 0.84, foam_noise);
	float foam = clamp((foam_band * 0.75 + foam_edge * 0.25) * foam_break + foam_wash * 0.25, 0.0, 1.0) * detail;
	foam *= step(-100.0, gh);
	col = mix(col, vec3(0.78, 0.91, 0.90), foam * 0.72);

	float whitecap = smoothstep(0.58, 0.95, wh / max(0.05, wave_amp))
		* clamp(wave_amp - 0.75, 0.0, 1.4)
		* (0.4 + 0.6 * foam_noise)
		* shore_att;
	col = mix(col, vec3(0.93, 0.97, 0.99), clamp(whitecap, 0.0, 1.0) * 0.5);

	// Shallow sheet lets the sand show through; deep water is nearly
	// opaque; from below (underwater_amt) it turns glassy like the
	// preview's 0.42 alpha.
	float alpha_surf = mix(0.72, 0.94, smoothstep(0.0, 3.0, depth));
	float alpha = mix(alpha_surf, 0.42, underwater_amt);
	ALBEDO = col;
	ALPHA = alpha;
}
