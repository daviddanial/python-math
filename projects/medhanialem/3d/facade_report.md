# Facade kit report: medhanialem.blend

- shop fronts: 79 (SHOP_* objects, each linked to the unit behind it)
- facade objects: 198, faces before modifiers: 62416

| value | is | source | note |
|---|---|---|---|
| `floor_to_floor` | 3.8 | **PHOTO** | same as rough_spec; galleries ~3.8 m apart on photo 2 |
| `slab_thickness` | 0.3 | **ASSUMED** |  |
| `materials.curtain_glass` | #1d646b | **PHOTO** | deeper blue-green reflective glass, calibrated from 2026-12-22 photos |
| `materials.spandrel_glass` | #133f46 | **PHOTO** | deep teal spandrel panels behind mullions |
| `materials.glazed_floor_glass` | #2a7f68 | **PHOTO** | richer translucent emerald-teal glass of the podium top floor |
| `materials.aluminium_frame` | #25292d | **PHOTO** |  |
| `materials.aluminium_white` | #dce0e3 | **PHOTO** | soft off-white so bright sunlight does not clip highlights |
| `materials.slab_edge` | #1c1e21 | **PHOTO** | weathered dark charcoal gallery slab bands |
| `materials.gallery_ceiling` | #dcd9d2 | **PHOTO** |  |
| `materials.shop_fascia` | #24272b | **PHOTO** |  |
| `materials.soffit` | #7a4d36 | **PHOTO** | muted brown/copper overhang |
| `materials.render_wall` | #cbc6be | **ASSUMED** | not used while the back mirrors the front |
| `materials.tip_frame` | #e2e5e7 | **PHOTO** | soft off-white window frames and roof canopy of the tip block |
| `materials.tip_spandrel` | #9fa5aa | **PHOTO** | medium slate-grey bands at the floor lines of the tip block |
| `materials.tip_glass` | #3d6e6e | **PHOTO** | deeper grey-green windows of the tip block |
| `materials.cladding_grey` | #8f969c | **PHOTO** | slate-grey ACP cladding panels of the tower side (matches photos & texture) |
| `materials.window_glass` | #18272e | **PHOTO** | dark punched windows |
| `materials.crown_glass` | #367d6a | **PHOTO** | richer green ribbon glass of the tower's top floor |
| `materials.fire_stair` | #2d2a28 | **PHOTO** | dark steel fire-escape cage |
| `materials.granite_black` | #16171a | **PHOTO** | polished black granite steps at the main door |
| `materials.granite_grey` | #8e8a84 | **PHOTO** | grey speckled granite piers each side of the door |
| `materials.granite_column` | #77716b | **PHOTO** | round polished granite column, warmer grey |
| `materials.soffit_white` | #f0f0ec | **PHOTO** | white soffit under the glass box over the door |
| `podium.front_path` | [[0.0, 15.6], [1.3, 5.9], [15.8, 1.0], [30.4, 0.0], [44.6, 1 | **MAP** |  |
| `tower.glass_from_floor` | 4 | **PHOTO** | under the tower the 4th floor is tower glass, not the green podium band (photos 1 and 3) |
| `podium.shop_setback` | 2.5 | **PHOTO** | gallery depth: railing to shop glass, photo 3; must equal front_setback_m in rough_spec |
| `podium.glazed_setback` | 1.5 | **PHOTO** | must equal floor 4 front_setback_m in rough_spec |
| `podium.shops.min_width` | 1.8 | **ASSUMED** | narrower slivers join their neighbour |
| `podium.shops.bay_max` | 1.6 | **PHOTO** | glass bays ~1.5 m on photo 3; curved fronts are flat bays |
| `podium.shops.door_width` | 1.8 | **ASSUMED** | double glass door; doors are behind signs/railings on all photos |
| `podium.shops.door_height` | 2.4 | **ASSUMED** |  |
| `podium.shops.door_every` | 11 | **ASSUMED** | a shop front longer than this gets several doors (bank 1, fast food 3) |
| `podium.shops.transom` | 2.6 | **PHOTO** | horizontal frame line across the shop glass, photo 3 |
| `podium.shops.glass_top` | 3.05 | **PHOTO** | glass runs almost to the gallery ceiling |
| `podium.shops.frame_width` | 0.06 | **PHOTO** | thin dark aluminium frames |
| `podium.shops.sign_height` | 0.5 | **PHOTO** | separate sign boards over the glass, all different widths (photo 3) |
| `podium.shops.display_depth` | 3.2 | **ASSUMED** | shop room depth: 0.9 was a display box; deepened 2026-12-21 for interior views |
| `podium.shop_floors` | ["b1", "ground", "1", "2", "3"] | **PHOTO** | b1 = the underground shops, OWNER 2026-12-23 |
| `podium.columns.spacing` | 8.0 | **ASSUMED** | white columns between shops (one visible on photo 3); structural grid not visible |
| `podium.columns.size` | 0.45 | **PHOTO** |  |
| `podium.gallery_levels` | ["1", "2", "3", "4"] | **PHOTO** | slab edges at these floor lines run out to the railing line (4 = roof of gallery 3) |
| `podium.slab_edge_height` | 0.85 | **PHOTO** | thick near-black band at each gallery floor line, photos 2 and 3 |
| `podium.slab_edge_projection` | 0.15 | **ASSUMED** |  |
| `podium.downlight_spacing` | 3.0 | **PHOTO** | small square lights in the gallery ceilings, photo 3 |
| `podium.roof_edge_height` | 0.8 | **PHOTO** | white roof edge over the glazed floor, photo 2 |
| `podium.railing_height` | 1.05 | **PHOTO** |  |
| `podium.railing_post_spacing` | 1.6 | **PHOTO** | about 2 glass panes per shop bay, photo 3 |
| `podium.railing_floors` | ["ground", "1", "2", "3"] | **PHOTO** | glass railings with steel posts, photo 3 (also along the raised ground walk) |
| `podium.glazed_floors` | ["4"] | **PHOTO** | green glass band above the 3rd gallery, photos 1 and 2 |
| `entrance.canopy.floors` | ["1"] | **PHOTO** | the teal glass box over the door covers the first-floor gallery |
| `podium.front_smooth` | true | **PHOTO** | galleries are one continuous curve on photos 2 and 3 |
| `entrance.step_overhang` | 1.0 | **PHOTO** | the steps run past the piers on both sides |
| `underground.floor` | b1 | **OWNER** |  |
| `underground.walk_width` | 2.2 | **ASSUMED** | open to the sky, from the ground-floor gallery's edge to the wall under the pavement |
| `underground.coping_width` | 0.3 | **ASSUMED** |  |
| `underground.stair_width` | 1.5 | **ASSUMED** |  |
| `underground.landing_length` | 2.0 | **ASSUMED** | the landing is also the bridge from the pavement to the ground-floor shops |
| `underground.stair_every` | 10 | **OWNER** | metres along the street, counted from the main door both ways |
| `underground.tread` | 0.28 | **ASSUMED** |  |
| `underground.riser_max` | 0.175 | **ASSUMED** | 22 steps for one floor of 3.8 m |
| `underground.from_x_m` | 4.0 | **ASSUMED** | left end: beside the tower's white corner column, which stands on the ground |
| `underground.to_x_m` | 64.0 | **ASSUMED** | right end: past the last shop, before the tip block |
| `underground.first_from_entrance` | 1.0 | **ASSUMED** | from the edge of the main door's platform to the foot of the first stair; all go down towards the door |
| `entrance.recess` | 1.5 | **PHOTO** | the door glass stands this far behind the shop-front line, between the piers |
| `entrance.steps` | 3 | **PHOTO** | photo 1 shows ~5 steps; here the walk is only one slab (0.3 m) above the street, so 3 low ones |
| `entrance.step_tread` | 0.5 | **ASSUMED** |  |
| `entrance.door_width` | 2.4 | **PHOTO** | double glass door in the middle bay |
| `entrance.door_height` | 2.6 | **PHOTO** | transom line across the whole glass front at the door head |
| `entrance.pier_width` | 0.9 | **PHOTO** | grey speckled granite (texture drawn here, not the photo) |
| `entrance.column_diameter` | 0.6 | **PHOTO** | round polished granite column at the right corner |
| `entrance.canopy.projection` | 0.6 | **PHOTO** | stands out past the gallery railing line |
| `entrance.canopy.panel_width` | 1.5 | **PHOTO** |  |
| `entrance.lamp_diameter` | 0.5 | **PHOTO** | white dome lamp hung under the soffit in front of the door |
| `podium.back_path` | [[63.9, 34.1], [46.3, 33.2], [31.6, 31.9], [17.3, 34.1]] | **MAP** | back wall points of the map outline, from the tip block to the notch behind the tower |
| `podium.back_smooth` | true | **OWNER** | the back mirrors the front: one smooth curve like the front |
| `tip.path` | [[67.6, 10.5], [75.0, 17.2], [80.2, 25.1], [74.9, 31.9], [63 | **MAP** | the map's straight pieces, kept straight |
| `tip.wall_setback` | 0.3 | **ASSUMED** | wall zone; = tip_setback_m of ground..3 in rough_spec |
| `tip.balcony_setback` | 1.5 | **PHOTO** | = tip_setback_m of floor 4 in rough_spec |
| `tip.balcony_floors` | ["4"] | **PHOTO** | top floor: balcony with a glass railing on steel posts |
| `tip.shop_floors` | ["ground", "1"] | **OWNER** | 2026-12-23: men's and women's clothing at the tip, on both lower floors |
| `tip.sign_band_floors` | ["ground", "1"] | **PHOTO** | full-width sign bands over the ground and first-floor shops (boards left blank) |
| `tip.mullion_spacing` | 1.5 | **PHOTO** | big windows in white frames |
| `tip.mullion_width` | 0.12 | **PHOTO** |  |
| `tip.mullion_depth` | 0.15 | **ASSUMED** |  |
| `tip.spandrel_height` | 0.9 | **PHOTO** | grey band at each floor line |
| `tip.sill_height` | 0.9 | **PHOTO** | transom across the windows |
| `tip.canopy_projection` | 0.9 | **PHOTO** | flat white roof canopy over the balcony |
| `tip.canopy_post_spacing` | 6.0 | **PHOTO** | thin white posts on the balcony edge |
| `tip.shop_doors` | 2 | **ASSUMED** | double doors at street level, one in the middle of each of the first walls from the front |
| `tip.shop_sign_band` | 0.6 | **PHOTO** | dark band with a blank board over the shop glass |
| `tip.roof_sign.width` | 9.0 | **PHOTO** |  |
| `tip.roof_sign.height` | 1.6 | **PHOTO** | the big roof sign's frame only: no lettering or logo is modelled |
| `tower.floors` | ["5", "6", "7", "8", "9", "10"] | **PHOTO** |  |
| `tower.crown_floor` | 10 | **PHOTO** | lighter top floor with white vertical frames under the roof overhang (photo 2) |
| `tower.cladding_faces` | ["right"] | **PHOTO** | right side white panels with a vertical glass slot (photo 2) |
| `tower.corner_column.front_width` | 4.5 | **PHOTO** | ~20 % of the tower front on photo 1 |
| `tower.corner_column.return_width` | 1.8 | **ASSUMED** | wraps onto the left side; seen at a steep angle on photo 3 |
| `tower.back_mirrors_front` | true | **OWNER** | owner 2026-12-21: curtain glass, stepped white bands and a corner column on the back, mirroring the front |
| `tower.curtain_wall.panel_width` | 1.2 | **PHOTO** | ~15 panels across the 18 m of front glass, photo 1 |
| `tower.curtain_wall.spandrel_height` | 1.4 | **PHOTO** | the white bands cover this row where they run |
| `tower.curtain_wall.mullion_width` | 0.05 | **PHOTO** |  |
| `tower.curtain_wall.mullion_depth` | 0.08 | **ASSUMED** | structural glazing: frames almost flush on the photos |
| `tower.curtain_wall.transom_height` | 0.05 | **PHOTO** |  |
| `tower.curtain_wall.transom_depth` | 0.06 | **ASSUMED** |  |
| `tower.band_height` | 1.4 | **PHOTO** | about 40 % of the storey: covers the spandrel row |
| `tower.band_depth` | 0.12 | **ASSUMED** | projection in front of the glass; reads as nearly flush |
| `tower.bands[10].length` | full | **PHOTO** |  |
| `tower.bands[9].length` | 15.3 | **PHOTO** |  |
| `tower.bands[8].length` | 12.4 | **PHOTO** |  |
| `tower.bands[7].length` | 9.2 | **PHOTO** |  |
| `tower.bands[6].length` | 5.9 | **PHOTO** |  |
| `tower.bands[5].length` | 2.7 | **PHOTO** |  |
| `tower.band_bevel` | 0.015 | **ASSUMED** |  |
| `tower.corner_column.panel_width` | 0.9 | **PHOTO** | 5 panels across, photo 3 |
| `tower.corner_column.panel_height` | 0.95 | **PHOTO** | 4 rows per storey, photo 3 |
| `tower.corner_column.seam` | 0.015 | **PHOTO** |  |
| `tower.corner_column.depth` | 0.35 | **ASSUMED** | stands proud of the glass |
| `tower.corner_column.from_ground` | true | **PHOTO** | runs down to the street, photos 1 and 3 |
| `tower.cladding_slot_width` | 0 | **PHOTO** | photo 2 suggested a glass slot; the 2026-12-21 photos show punched windows instead (1.4 brings the slot back) |
| `tower.punched_windows.width` | 1.5 | **PHOTO** |  |
| `tower.punched_windows.height` | 1.3 | **PHOTO** |  |
| `tower.punched_windows.sill` | 0.95 | **PHOTO** |  |
| `tower.punched_windows.spacing` | 3.2 | **PHOTO** | about two windows per 6-7 m of wall |
| `tower.fire_stair.diameter` | 2.4 | **PHOTO** | round steel cage with a spiral stair, dark steel |
| `tower.fire_stair.from_corner` | 1.8 | **ASSUMED** | distance of its landings from the back corner |
| `tower.fire_stair.above_roof` | 1.2 | **PHOTO** |  |
| `tower.edge_fins.length` | 0.9 | **PHOTO** |  |
| `tower.edge_fins.size` | 0.18 | **ASSUMED** |  |
| `tower.crown.fin_spacing` | 0.6 | **PHOTO** |  |
| `tower.crown.fin_depth` | 0.25 | **ASSUMED** |  |
| `tower.roof_overhang.projection` | 2.2 | **PHOTO** |  |
| `tower.roof_overhang.rise` | 1.0 | **PHOTO** | the overhang flares up and out |
| `tower.roof_overhang.thickness` | 0.35 | **ASSUMED** |  |
| `tower.roof_overhang.rib_spacing` | 2.4 | **PHOTO** |  |
| `tower.roof_overhang.rib_depth` | 0.25 | **ASSUMED** |  |
| `tower.roof_overhang.insets_per_face` | 3 | **PHOTO** | white rectangles in the underside, photo 1 |
| `tower.roof_overhang.inset_size` | [1.6, 0.9] | **PHOTO** |  |

Sources: MAP 3, PHOTO 100, OWNER 6, ASSUMED 33
