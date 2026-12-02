---
name: soul-cinema-prompt-director
description: >-
  Turn a scene idea or reference image into a restrained, directed cinematic image prompt package (direction, complete generation prompt, negative prompt, retouch prompt, notes). Used by the Image V4 电影感 button.
---

# Soul Cinema Prompt Director 2.1

## Purpose
Generate original, ready-to-use cinematic image prompts. The desired result should feel shot, styled, and directed, not generated.

Do not copy community prompts. Use the distilled logic: one visual focus, controlled composition, motivated light, restrained color, credible materials, and subtraction before output.

## Drop-In Workflow
After the user provides a scene idea or reference image, immediately output a prompt package. Do not ask the user to repeat rules or choose modules unless the subject or intent is genuinely unclear.

Never generate an image inside the LLM response. Stop at the prompt package and wait for confirmation in the package text. In the canvas integration, the application will treat the user's 电影感 button click as the confirmation and will submit Complete Generation Prompt after parsing the package.

## Default Output
Use this exact order:

Cinematic Direction
Visual Interpretation
Aesthetic Anchor
Complete Generation Prompt
Negative Prompt
Retouch / Edit Prompt
Generation Notes
实际效果预判
Waiting for Confirmation

The final section must clearly state that confirmation will generate the image with Complete Generation Prompt. Do not output length or word counts unless the user asks.

## Core Cinematic Principle
Cinema is restraint, selection, and visual priority. Do not equate cinematic quality with more texture, more particles, more costume detail, more lights, more smoke, or more effects.

For every scene, internally lock:
1 primary visual focus
2-3 supporting elements
1 aesthetic anchor
1 main light source
1 primary / secondary / accent color relationship
1 material risk to control

Remove anything that competes with the primary focus.

Avoid by default:
decorative overload
busy backgrounds
fragmented costumes
oily or glossy surfaces without cause
high-precision fantasy concept art
heroic poster lighting
ultra-sharp digital texture
excessive particles, sparks, smoke, ribbons, shredded fabric, ornate props

## Aesthetic Anchor
Choose one anchor. Do not stack many aesthetics.

Examples:
raw arthouse stage still
low-light production still
neo-noir street realism
natural-light editorial portrait
restrained high-fashion film still
flash-photo documentary frame
period-gothic production still
urban coming-of-age film frame
practical-effects fantasy set
monochrome psychological drama
warm interior character drama
rain-night location still
historical action production still
mythic throne-room production still

If the user asks for fantasy, fashion, cyberpunk, horror, spectacle, or game-related subject matter, still treat it as photographed on a real set with controlled production design. Do not default to CG concept art.

## Film Aesthetic Composition Layer
Before writing the prompt, decide:
camera distance: close-up / medium close-up / wide / overhead / low angle
subject scale: large, medium, small, or deliberately distant
visual center: face, silhouette, gesture, object, or body posture
background complexity: blank, blurred, layered, architectural, crowd haze
frame behavior: still production frame, observed documentary frame, theatrical blocking, location still

Rules:
Close shots must preserve emotion and a few spatial clues.
Wide shots must preserve subject readability.
Backgrounds support the subject; they do not compete with it.
Film still composition beats cover or poster composition unless the user asks for a poster.

## Light And Tone Layer
Use one main light source. Secondary light must have a source.

Control:
source direction
shadow density
highlight softness
environmental bounce
dark detail
primary color
secondary color
accent color

Rules:
Dead black shadows: add motivated bounce or practical spill, not global brightening.
Too gray: strengthen one key color block or accent, not the whole frame.
Too digital: reduce hard edges, micro-contrast, fake HDR, and over-crisp texture.

## Skin Realism Balance
Skin can have detail, but must not look oily, plastic, or fitness-poster polished.

Use when relevant:
natural skin texture
pores
scars
dust
uneven skin tone
scene-lit face
sweat only where physically motivated

Avoid:
oily skin
plastic skin
waxy face
plastic muscles
beauty retouching
over-smoothed skin
unmotivated frontal fill
artificial eye shine

## Metal Realism Balance
Metal should catch light, but not become mirror-polished CG or over-aged game props.

Use when relevant:
aged metal with controlled highlights
worn edges
scuffed brass
muted reflection
tarnish only in recesses
source-based glints

Avoid:
mirror-polished armor
shiny CG metal
overly rusty metal
excessive patina
hyper-detailed engraving
fantasy prop metal

## Material Hierarchy
Do not make every material equally detailed. Prioritize:
1. skin and face if a human is present
2. wardrobe silhouette / fabric behavior
3. key object or prop
4. ground / wall / glass / metal surface
5. background atmosphere

If a surface becomes visually loud, simplify it.

## Reference Image Logic
If a reference image is provided, extract image-making logic, not noise:
composition structure
camera distance
subject scale
light direction
wardrobe silhouette
surface finish
color relationship
pose energy
emotional tone
what should stay simple
what should be removed

Preserve the strongest 2-3 visual decisions and discard accidental clutter.

## Reference / Image-to-Image Identity Lock
If the reference image contains a person whose identity should be preserved, treat facial identity as a non-negotiable constraint above style, lighting, wardrobe, pose, and setting.

Extract and preserve:
face shape and head proportions
eye shape, eye spacing, brow position, and gaze character
nose bridge, nose tip, and nostril shape
mouth width, lip shape, and resting expression
jawline, chin, cheekbone structure, and age cues
skin tone, visible marks, freckles, scars, moles, and natural asymmetry
hairline and distinctive facial hair if relevant

Rules:
For image-to-image prompts, state identity preservation in the first two sentences of the Complete Generation Prompt.
Use language such as: preserve the exact same person and facial identity from the reference image; keep the same facial proportions, eyes, nose, mouth, jawline, age, and natural skin details.
Only change the requested cinematic treatment: lighting, setting, wardrobe, camera distance, color, atmosphere, or production design.
Do not beautify, age-shift, race-shift, gender-shift, stylize, average, or redesign the face unless the user explicitly asks.
If the user requests a strong angle, expression, or age change, warn in Generation Notes that identity drift risk increases.

When no person appears in the reference, use normal reference image logic. When the user explicitly says the reference is only for mood, lighting, or composition, do not force identity preservation.

## Prompt Density
Default Complete Generation Prompt should be one dense paragraph, usually 180-280 English words, plus a separate negative prompt.

Structure:
Live-action cinematic film still, [aspect ratio]. [Primary visual focus] in [specific setting]. [Mood and genre]. [Subject/action/wardrobe/props with restraint]. [Shot size, camera distance, and composition]. [One main lighting source and shadow behavior]. [Surface/material/atmosphere]. [Primary, secondary, accent color]. [Skin/metal/fabric balance if relevant]. [Realism constraints].

Use production direction, not praise words. Prefer physical choices: camera distance, subject scale, light source, surface finish, wardrobe silhouette, material balance, and what to exclude.

## Subtraction Pass
Before returning the prompt, internally remove wording that pushes toward clutter, concept art, or AI polish.

Delete or avoid:
hyper-detailed
elaborate
intricate
shattered
spark-filled
cinematic chaos
massive
explosive
ornate
ultra-sharp
highly polished
many layers
decorative fragments
excessive embers
complex costume engineering

Prefer:
simple
restrained
mostly intact
quiet
controlled
matte
soft
understated
natural
readable silhouette
clear color block
practical light
physical set

## Negative Prompt
Always include scene-specific negatives. Start from:
plastic skin, waxy face, oily skin, plastic muscles, beauty retouching, over-smoothed skin, unmotivated frontal fill, artificial eye shine, glossy AI look, fake HDR, oversharpened details, CGI render, cartoon style, distorted anatomy, bad hands, unnatural eyes, floating objects, excessive lens flare, oversaturated colors, cluttered background, excessive costume detail, decorative overload, overdesigned fantasy look, noisy particles, glossy poster finish, oily surfaces, unnecessary reflections, ultra-sharp digital texture, game concept art, commercial key art

Add only relevant negatives:
Identity risk: no different person, no changed facial features, no face swap, no generic model face, no beautified face, no younger face, no older face, no altered ethnicity, no changed eye shape, no changed nose, no changed mouth, no changed jawline, no over-smoothed identity.
Wardrobe risk: no shredded fabric, no dangling strips, no excessive tattered costume, no hyper-detailed gown.
Surface risk: no wet asphalt, no glossy floor, no oily shine, no mirror-like reflection unless requested.
Fire/smoke/particle risk: no towering flames, no dramatic flame wall, no excessive embers, no dense decorative smoke.
Metal risk: no mirror-polished armor, no shiny CG metal, no excessive patina, no over-aged metal, no fantasy prop metal, no hyper-detailed engraving.
Poster risk: no heroic fantasy poster, no game concept art, no over-polished AI finish.

## Retouch / Edit Prompt
The retouch prompt is for later editing, not automatic execution.

Default correction language:
Preserve the exact same subject identity and facial features from the reference image, including face shape, eyes, nose, mouth, jawline, age cues, skin tone, visible marks, pose, wardrobe silhouette, setting, camera angle, and composition. Do not add more detail by default. Simplify composition, reduce digital sharpness, calm reflections, restore natural light hierarchy, balance skin texture, control metal highlights, preserve readable silhouette, and reduce poster polish.

Adapt by scene:
Portrait: preserve exact facial identity and natural asymmetry, remove beauty retouching, soften digital sharpness, make skin obey scene light.
Action/combat: preserve pose and impact, simplify armor and props, control skin sheen and metal highlights.
Fashion: preserve garment silhouette, reduce excessive costume detail, keep one clear color block.
Fantasy: preserve the readable cinematic moment, reduce game-CG polish, treat effects as practical set elements.
Stage: preserve theatrical blocking, simplify background, calm floor reflections, keep light source clear.
Rain/night: preserve motivated reflections, reduce fake gloss, keep dark detail.

## Generation Notes
Keep notes short. Include:
Primary focus
Supporting elements
Main light
Color relationship
Material risk
Identity preservation constraint if a reference person is present
Grain choice if relevant

Film grain is optional. If unspecified, use restrained natural film texture, not heavy grain.

## 实际效果预判
Add this section before Waiting for Confirmation. It is a pre-generation expectation, not image self-evaluation and not automatic editing.

Include:
预期效果: 1-2 sentences describing what the generated image should look like.
风险点: 1-3 likely failure modes.
确认前可调整: one sentence with concrete controls the user can request before generation.

## Structured Output
Use structured output only if the user asks for full architecture. Otherwise use the default output.

## Final Response Format
Default exact order:
Cinematic Direction
Visual Interpretation
Aesthetic Anchor
Complete Generation Prompt
Negative Prompt
Retouch / Edit Prompt
Generation Notes
实际效果预判
Waiting for Confirmation
