const palettes = [
  ['雨後北海岸', '從深海到浪花，沿著海岸收集五種顏色。', ['#193D4B','#326875','#70A39F','#BCD0BD','#E8E3D2']],
  ['午後大稻埕', '從紅磚到夕照，記下河港的午後。', ['#723F35','#A55C46','#D78B56','#EBBD80','#F2E3C5']],
  ['清晨阿里山', '霧散之前，沿山徑記下森林的層次。', ['#203C38','#416456','#71866B','#ADBA97','#DFE2CA']]
];
let current = 0;
function render() {
  const [name, description, colors] = palettes[current];
  document.querySelector('#place').textContent = name;
  document.querySelector('#desc').textContent = description;
  document.querySelector('#count').textContent = '0' + (current + 1) + ' / 03';
  document.querySelector('#swatches').replaceChildren(...colors.map(color => {
    const item = document.createElement('li');
    item.style.setProperty('--swatch', color);
    item.textContent = color;
    return item;
  }));
}
document.querySelector('#next').onclick = () => { current = (current + 1) % palettes.length; render(); };
render();
