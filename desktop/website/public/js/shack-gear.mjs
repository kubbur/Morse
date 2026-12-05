import { equipment } from './shack-model.mjs';

// Equipment portraits share a fixed pixel grid so a moved item keeps its silhouette in either window.
export function drawGear(canvas) {
  const item=equipment(canvas.dataset.portrait);
  const c=canvas.getContext('2d');
  if (!item || !c) return;
  const {slot,level}=item;
  const metal=['#aab6a1','#9aada5','#b9c9a4','#c6b895','#bec9be','#ddc991'][level];
  const rect=(x,y,w,h,color)=>{c.fillStyle=color;c.fillRect(x,y,w,h);};
  const shape=(points,color)=>{
    c.fillStyle=color;c.beginPath();c.moveTo(...points[0]);
    for (const [x,y] of points.slice(1)) c.lineTo(x,y);
    c.closePath();c.fill();
  };
  const line=(x,y,x2,y2,color,width=1.4)=>{c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.stroke();};
  const disc=(x,y,r,color)=>{c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();};
  const deck=(x,y,w,h,color)=>{
    shape([[x,y],[x+10,y-7],[x+w+10,y-7],[x+w,y]],color);
    rect(x,y,w,h,'#49534d');shape([[x+w,y],[x+w+10,y-7],[x+w+10,y+h-7],[x+w,y+h]],'#344039');
  };
  canvas.width=144;canvas.height=72;c.imageSmoothingEnabled=false;
  c.fillStyle='#10191455';c.beginPath();c.ellipse(74,59,54,4,0,0,Math.PI*2);c.fill();
  if (item.id==='kubbur-paddle') {
    deck(33,36,72,13,'#445a53');
    for (const y of [29,41]) {
      rect(55,y,35,6,'#25332e'); disc(59,y+3,2.5,'#a9b5ac');
      rect(78,y,8,4,'#a44531');rect(83,y-1,28,7,'#718078');
    }
    disc(37,44,4,'#1b2121'); return;
  }
  if (item.id==='vibroplex-original') {
    deck(17,46,99,9,'#292e2b');
    for (const x of [41,65,102]) {rect(x,25,5,18,'#939f98');disc(x+2,25,4,'#d6d9c9');}
    line(29,36,109,30,'#c0c7bd',3);
    rect(78,26,10,10,'#d2c9a0');rect(83,27,2,8,'#767a6b');
    line(49,24,67,24,'#d4d7c9',3);disc(48,30,4,'#e3cf93');
    rect(21,31,11,9,'#875737');disc(26,29,6,'#372c23');return;
  }
  if (item.id==='elecraft-kh1') {
    deck(47,20,37,36,metal);line(73,15,91,0,'#aaa',1);
    rect(51,24,27,8,'#b4ca93');disc(68,42,7,'#28382d');return;
  }
  if (item.id==='0-3') {
    // A pocket paddle with a folding clamp and narrow finger pieces.
    deck(42,32,40,17,'#899b96');
    rect(42,34,41,12,'#2a3839');rect(48,47,8,9,'#83908b');
    rect(48,54,28,3,'#b4c2bd');disc(71,52,4,'#343b3a');
    for (const y of [26,39]) {
      line(61,y+1,95,y+1,'#d8dcd2',3);disc(65,y,4,'#515e59');
      shape([[85,y-2],[109,y-3],[114,y],[109,y+4],[85,y+3]],'#ec784a');
      for (let x=96;x<109;x+=4) rect(x,y-1,1,4,'#9d4c36');
    }
    line(42,39,30,39,'#121b1b',3);line(30,39,24,33,'#121b1b',3);return;
  }
  if (item.id==='bencher-by1' || item.id==='0-4') {
    const dark=item.id==='bencher-by1';
    deck(20,49,93,8,dark?'#141c1d':'#83998e');
    for (const x of [34,54,76]) {
      rect(x,25,6,20,'#a1afad');rect(x+1,24,2,18,'#f2f3ea');
      disc(x+3,24,4,'#dcdbbc');line(x,24,x+5,24,'#6c7770');
    }
    for (const y of [28,40]) {
      line(37,y,100,y,'#e2e1cd',2);
      shape([[86,y],[99,y-6],[114,y-5],[119,y],[112,y+4],[90,y+4]],dark?'#ad4934':'#4d9585');
    }
    line(25,42,46,19,'#ced3ca',2);line(46,19,76,19,'#ced3ca',2);return;
  }
  if (item.id==='0-1') {
    deck(37,45,61,8,'#74887e');rect(52,29,8,14,'#c6b181');
    line(44,32,93,22,'#c1cbba',4);disc(56,30,4,'#243632');
    rect(81,17,21,7,'#cb9758');disc(91,18,7,'#d3aa6a');rect(85,37,4,6,'#dfc48e');return;
  }
  if (item.id==='0-5') {
    deck(16,46,100,11,'#a67848');rect(19,49,96,3,'#6d432c');
    for (const x of [30,49,67]) {rect(x,20,9,25,'#b69451');rect(x+2,20,3,25,'#ffe7a6');disc(x+4,19,5,'#e0bd6e');}
    for (const y of [27,39]) {line(31,y,112,y,'#eab865',3);disc(104,y,8,'#7a4734');disc(107,y-2,6,'#aa6b44');}return;
  }
  if (slot===0) {
    deck(21,49,90,6,level===5?'#997c53':'#69766b');
    if (level<2) {
      rect(45,28,10,18,metal);rect(59,23,5,21,'#98a887');
      line(36,35,103,23,metal,4);disc(49,32,5,'#37443a');disc(49,32,2,'#dccaa1');
      rect(90,20,14,7,'#2e3c31');disc(100,20,7,level===0?'#52644e':'#c7b280');
      for(let i=0;i<4;i++)line(66+i,33,69+i,42,'#9f9e81',1);
      rect(36,40,5,7,'#d2c38d');rect(66,41,7,4,'#cfb875');
    } else {
      deck(32,38,52,8,metal);
      [0,12].forEach((dy,n)=>{
        line(52,29+dy,98,29+dy,'#b8b897',3);disc(53,30+dy,4,'#d0b678');
        shape([[90,25+dy],[111,23+dy],[118,28+dy],[113,31+dy],[91,32+dy]],['#875f47','#bd8368','#759d87','#dec690'][level-2]);
        disc(41,33+dy,2,'#39463c');line(63,27+dy,70,27+dy,'#39463c',1);
      });
    }
  } else if (slot===1) {
    // Width, height, screen width, colour, tuning dial radius and side guards.
    const panels={
      'qrplabs-qmx':[73,23,40,'#b4cc71',5,0],
      'elecraft-kx2':[94,32,48,'#dfbd6e',9,3],
      'yaesu-ft891':[106,25,49,'#e3eae9',10,0],
      'xiegu-x6200':[98,39,53,'#43c4d1',9,7],
      'icom-ic705':[84,44,46,'#6fb4ea',8,3],
      'icom-ic7300':[117,47,56,'#91cdfc',15,0],
      '1-0':[68,25,26,'#c8d984',7,0], '1-1':[89,31,33,'#e7a04c',9,0],
      '1-2':[107,33,48,'#9bd8bc',10,0], '1-3':[78,34,34,'#c2d09a',8,7],
      '1-4':[113,41,50,'#93bbe9',13,3], '1-5':[125,49,66,'#deab5d',16,0]
    };
    const [w,h,display,glow,r,guard]=panels[item.id] || panels['1-0'];
    const x=Math.floor((134-w)/2), y=56-h, dx=x+w-r-6, dy=y+Math.floor(h/2);
    deck(x,y,w,h,level===0?'#737e62':'#617279');
    rect(x+1,y+1,w-2,h-2,level===0?'#424e36':'#222c31');
    for(let j=0;j<w-20;j+=5) line(x+6+j,y-2,x+11+j,y-5,'#243132',1);
    const sx=x+(w>80?14:5), sy=y+4;
    rect(sx-1,sy-1,display+2,h-11,'#111b24');
    rect(sx,sy,display,9,glow);
    for(let j=0;j<6;j++){const a=sx+3+4*j;rect(a,sy+2,3,5,'#293939');rect(a+1,sy+3,1,2,glow);}
    if (h>=34) for(let j=0;j<display;j++) {
      const amp=2+Math.round((h-26)*(.13+.52*Math.pow(Math.cos(j*.24),12)+.15*Math.sin(j*8)));
      rect(sx+j,y+h-10-amp,1,amp,j===display/2?'#ff9a64':glow);
    }
    for (const [a,b,size] of [[dx,dy,r],...(w>80?[[x+7,y+8,4],[x+7,y+h-9,4]]:[])]) {
      disc(a,b,size,'#091012');disc(a,b,size-1,'#66716d');disc(a,b,size-2,'#283537');
      line(a,b-size+1,a+1,b-size+3,glow,1.5);
    }
    for(let j=0;j<display-3;j+=7)rect(sx+j,y+h-6,5,3,j?'#829390':'#e6894b');
    if (guard) for(const a of [x-guard,x+w]) {rect(a,y-2,guard,h+4,'#131d1e');rect(a,y+4,guard,3,metal);}
  } else {
    const mast=level===3?79:72;
    line(mast,11,mast,55,metal,2);line(mast,54,mast-8,59,'#667a66');line(mast,54,mast+10,59,'#667a66');
    if(level<=2) {
      const apex=level===2?40:12;
      line(12,level===2?44:38,mast,apex,metal,1.5);line(mast,apex,131,level===2?12:38,metal,1.5);
      for(const x of [15,128])disc(x,level===2?(x===15?43:13):37,2,'#cbb985');
      if(level===1)for(const x of [41,101])disc(x,25,2.5,'#d8bb82');
      line(mast,apex,mast+4,55,'#708875',1);rect(mast-2,apex-2,5,4,'#d0bd89');
    } else if(level===3) {
      line(mast,8,mast,52,'#cbd3ae',3);for(const x of [35,54,105,120])line(mast,40,x,56,metal);
    } else {
      const levels=level===5?[13,32]:[21];
      for(const y of levels) {
        line(28,y+8,113,y-5,metal,2.4);
        for(let j=0;j<(level===5?7:4);j++){const x=32+j*(level===5?12:24),h=12-j*.7;line(x-h,y+8-j*2-h,x+h,y+8-j*2+h,'#b8c8a5',1.7);}
      }
      if(level===5){line(68,55,72,8,metal);line(77,55,72,8,metal);for(let y=30;y<54;y+=6)line(70,y,75,y+5,metal,1);}
    }
  }
}
