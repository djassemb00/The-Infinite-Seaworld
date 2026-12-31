shader_type sky;

// Simulated sky dome, ported from the web preview (src/world/sky.js):
// horizon-to-zenith gradient, tight sun disc + warm glow, sunset
// azimuth band, and an FBM cloud layer advected by the wind offset.
// Uniforms are driven per-frame by world.gd from the sampled
// day/night cycle (sky/sun colours, cloud cover, offset).

uniform vec3 zenith_color : source_color = vec3(0.165, 0.365, 0.588);
uniform vec3 horizon_color : source_color = vec3(0.663, 0.788, 0.831);
uniform vec3 sun_dir = vec3(0.0, 1.0, 0.0);
uniform vec3 sun_color : source_color = vec3(1.0, 0.914, 0.690);
uniform vec3 cloud_lit : source_color = vec3(0.957, 0.969, 0.980);
uniform vec3 cloud_shade : source_color = vec3(0.561, 0.639, 0.710);
uniform float cloud_cover = 0.35;
uniform vec2 cloud_offset = vec2(0.0, 0.0);

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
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

float fbm(vec2 p) {
	float sum = 0.0;
	float amp = 0.55;
	mat2 rot = mat2(vec2(0.8, 0.6), vec2(-0.6, 0.8));
	for (int i = 0; i < 5; i++) {
		sum += vnoise(p) * amp;
		p = rot * p * 2.03;
		amp *= 0.55;
	}
	return sum;
}

void sky() {
	vec3 dir = EYEDIR;
	float h = dir.y;

	// Base gradient: horizon haze to zenith, ground haze below.
	vec3 col = mix(horizon_color, zenith_color, pow(clamp(h, 0.0, 1.0), 0.58));
	col = mix(col, horizon_color * 0.82, smoothstep(0.0, -0.25, h));

	// Sun glow: tight disc halo + wide warm wash, muted by cloud cover.
	float sun_amt = max(dot(dir, sun_dir), 0.0);
	float glow_mute = 1.0 - cloud_cover * 0.65;
	col += sun_color * (pow(sun_amt, 420.0) * 2.6 + pow(sun_amt, 28.0) * 0.5 + pow(sun_amt, 4.0) * 0.16) * glow_mute;

	// Sunset band: warm colour hugging the horizon near the sun azimuth.
	vec2 dir_az = normalize(dir.xz + vec2(1e-5));
	vec2 sun_az = normalize(sun_dir.xz + vec2(1e-5));
	float az = pow(max(dot(dir_az, sun_az), 0.0), 3.0);
	float band = 1.0 - smoothstep(0.0, 0.35, abs(h - 0.02));
	col += sun_color * az * band * 0.28 * glow_mute;

	// Clouds on a projected plane, advected by wind offset.
	if (h > -0.03) {
		vec2 cuv = dir.xz / (h + 0.22) * 0.45 + cloud_offset;
		float n = fbm(cuv);
		float edge0 = 1.0 - cloud_cover;
		float cov = smoothstep(edge0 - 0.10, edge0 + 0.30, n);
		float horizon_fade = smoothstep(-0.01, 0.13, h);
		// Lit tops, shaded bellies; bright silver lining near the edge.
		vec3 cloud_col = mix(cloud_shade, cloud_lit, clamp(n * 1.35 - cloud_cover * 0.25, 0.0, 1.0));
		float lining = clamp(1.0 - abs(n - edge0) / 0.22, 0.0, 1.0);
		cloud_col += sun_color * lining * 0.18 * glow_mute;
		col = mix(col, cloud_col, cov * horizon_fade);
	}

	COLOR = col;
}
