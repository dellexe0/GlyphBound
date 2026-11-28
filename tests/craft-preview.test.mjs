import test from 'node:test';
import assert from 'node:assert/strict';
import {renderCraftPreviewScene} from '../src/entities/AsciiSprites.js';
import {ArpgBuild} from '../src/rpg/ArpgSystem.js';

function preview(yaw, slot, zoom=1.4) {
  const cells=[],build=new ArpgBuild();build.craftFocusSlot=slot;
  const renderer={width:460,height:300,beginFrame(){},drawGlyph(){},drawOccluder(){},
    drawLitGlyph(...args){cells.push(args);}};
  renderCraftPreviewScene(renderer,460,300,yaw,zoom,build,0);
  return cells;
}

test('full crafting preview fits the detailed knight and resting sword at every rotation',()=>{
  for(let i=0;i<24;i++) {
    const cells=preview(i*Math.PI/12,'Look');
    assert.ok(cells.length>250&&cells.length<2200,'preview lost its readable, bounded character surface');
    for(const [x,y,size] of cells) {
      assert.ok(x-size/2>=5 && x+size/2<=455,`horizontal clipping at rotation ${i}`);
      assert.ok(y-size/2>=5 && y+size/2<=295,`vertical clipping at rotation ${i}`);
    }
  }
});

test('equipment focus follows the tall model anatomy and keeps full legs visible',()=>{
  const heights={};
  for(const slot of ['Helm','Shoulders','Chest','Gloves','Legs','Boots']) {
    const visible=preview(.6,slot,1.15).filter(a=>a[1]>=0&&a[1]<=300);
    assert.ok(visible.length>40,slot+' empty');
    heights[slot]=visible.reduce((sum,a)=>sum+a[11],0)/visible.length;
    if(slot==='Legs')assert.ok(visible.some(a=>a[11]<3)&&visible.some(a=>a[11]>18),'leg framing must include both knees/hips and boots');
  }
  assert.ok(heights.Helm>33 && heights.Helm>heights.Chest+6);
  assert.ok(heights.Chest>heights.Legs+8);
  assert.ok(heights.Boots<8);
});
