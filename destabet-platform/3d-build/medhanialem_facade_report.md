# Facade kit report: medhanialem.blend

- shop fronts: 108 (SHOP_* objects, each linked to the unit behind it)
- facade objects: 227, faces before modifiers: 64432

| value | is | source | note |
|---|---|---|---|
| `floor_to_floor` | 3.8 | **PHOTO** | same as rough_spec; galleries ~3.8 m apart on photo 2 |
| `slab_thickness` | 0.3 | **ASSUMED** |  |
| `materials.curtain_glass` | #2f8a8f | **PHOTO** | blue-green, photos 1 and 3 |
| `materials.spandrel_glass` | #1f5c63 | **PHOTO** |  |
| `materials.glazed_floor_glass` | #3a9a7a | **PHOTO** | greener glass of the podium top floor, photos 1 and 2 |
| `materials.aluminium_frame` | #2b2f33 | **PHOTO** |  |
| `materials.aluminium_white` | #e8eaeb | **PHOTO** |  |
| `materials.slab_edge` | #121314 | **PHOTO** | near-black gallery edges, photos 2 and 3 |
| `materials.gallery_ceiling` | #e6e4df | **PHOTO** |  |
| `materials.shop_fascia` | #2a2d31 | **PHOTO** |  |
| `materials.soffit` | #7f5038 | **PHOTO** | muted brown/copper overhang, photo 1 (#9a5a35 rendered too orange) |
| `materials.render_wall` | #d4d0c8 | **ASSUMED** | not used while the back mirrors the front |
| `podium.front_path` | [[0.0, 15.6], [1.3, 5.9], [15.8, 1.0], [30.4, 0.0], [44.6, 1 | **MAP** |  |
| `tower.glass_from_floor` | 4 | **PHOTO** | under the tower the 4th floor is tower glass, not the green podium band (photos 1 and 3) |
| `podium.shop_setback` | 2.5 | **PHOTO** | gallery depth: railing to shop glass, photo 3; must equal front_setback_m in rough_spec |
| `podium.glazed_setback` | 1.5 | **PHOTO** | must equal floor 4 front_setback_m in rough_spec |
| `podium.shops.min_width` | 1.8 | **ASSUMED** | narrower slivers join their neighbour |
| `podium.shops.bay_max` | 1.6 | **PHOTO** | glass bays ~1.5 m on photo 3; curved fronts are flat bays |
| `podium.shops.door_width` | 1.8 | **ASSUMED** | double glass door; doors are behind signs/railings on all photos |
| `podium.shops.door_height` | 2.4 | **ASSUMED** |  |
| `podium.shops.transom` | 2.6 | **PHOTO** | horizontal frame line across the shop glass, photo 3 |
| `podium.shops.glass_top` | 3.05 | **PHOTO** | glass runs almost to the gallery ceiling |
| `podium.shops.frame_width` | 0.06 | **PHOTO** | thin dark aluminium frames |
| `podium.shops.sign_height` | 0.5 | **PHOTO** | separate sign boards over the glass, all different widths (photo 3) |
| `podium.shops.display_depth` | 0.9 | **ASSUMED** |  |
| `podium.shop_floors` | ["ground", "1", "2", "3"] | **PHOTO** |  |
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
| `podium.front_smooth` | true | **PHOTO** | galleries are one continuous curve on photos 2 and 3 |
| `podium.back_path` | [[80.2, 25.1], [74.9, 31.9], [63.9, 34.1], [46.3, 33.2], [31 | **MAP** | back wall points of the map outline, up to the notch behind the tower |
| `podium.back_smooth` | true | **OWNER** | the back mirrors the front: one smooth curve like the front |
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
| `tower.cladding_slot_width` | 1.4 | **PHOTO** |  |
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

Sources: MAP 2, PHOTO 56, OWNER 2, ASSUMED 18
