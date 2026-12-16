const photos = [
  {file:'starting-line.jpg', caption:'Ready at the starting line', alt:'Students lined up on the school field for a race during a previous sports week.'},
  {file:'medal-winners.jpg', caption:'Celebrating our medal winners', alt:'A group of sports participants wearing medals and holding certificates at a previous sports week.'},
  {file:'trophy-presentation.jpg', caption:'A moment of sporting pride', alt:'School sports participants and staff gathered for a trophy presentation at a previous sports week.'},
  {file:'champions.jpg', caption:'Together, we celebrate our champions', alt:'A group on the school field holding letters that spell champions, with a trophy from a previous sports week.'},
  {file:'winners-podium.jpg', caption:'On the winners’ podium', alt:'Three medal winners standing on a podium with certificates at a previous sports week.'},
  {file:'road-run.jpg', caption:'Sport beyond the school field', alt:'Participants taking part in a road run during a previous sports week.'}
];

export const SPORTS_WEEK_START='2026-12-17T08:00:00+05:30';
export function sportsWeekCountdown(now=Date.now()){
  const remaining=Math.max(0,Math.ceil((Date.parse(SPORTS_WEEK_START)-now)/1000));
  return {days:Math.floor(remaining/86400),hours:Math.floor(remaining%86400/3600),minutes:Math.floor(remaining%3600/60),seconds:remaining%60,started:now>=Date.parse(SPORTS_WEEK_START)};
}

function countdownMarkup(){
  return `<div class="sports-week-countdown"><p class="sports-countdown-heading" data-countdown-heading>Starts in</p><div class="sports-countdown-clock" role="timer" aria-live="off" aria-label="Countdown to Sports Week" data-countdown-clock>${[['days','Days'],['hours','Hours'],['minutes','Minutes'],['seconds','Seconds']].map(([key,label])=>`<div class="sports-countdown-cell"><span class="sports-countdown-value" data-countdown-unit="${key}">00</span><span class="sports-countdown-unit">${label}</span></div>`).join('')}</div><p class="sports-week-start"><time datetime="${SPORTS_WEEK_START}">Starts at <strong>8:00 AM IST</strong> on December 17</time></p></div>`;
}

export function sportsWeekMarkup(){
  return `<section id="sportsWeek" class="sports-week container" aria-labelledby="sportsWeekHeading"><div class="sports-week-copy"><p class="sports-week-kicker">PM SHRI Jaluguti Higher Secondary School</p><h1 id="sportsWeekHeading">Sports Week <span>2026</span></h1><p class="sports-week-date-label">Event dates</p><p class="sports-week-event-dates">December 17, 18, and 19, 2026</p>${countdownMarkup()}<p class="sports-week-invitation">Three days of sport, teamwork and school spirit.</p><p class="sports-week-archive-label">A look back at previous sports weeks</p></div><div class="sports-week-gallery" role="region" aria-roledescription="carousel" aria-label="Photographs from previous sports weeks"><div class="sports-week-photos">${photos.map((p,i)=>`<figure class="sports-week-slide" ${i?'hidden':''} data-sports-index="${i}" aria-label="Photograph ${i+1} of ${photos.length}"><img ${i?'data-src':'src'}="/assets/sports-week/${p.file}" alt="${p.alt}" ${i?'':'fetchpriority="high"'} decoding="async"><figcaption>${p.caption}</figcaption></figure>`).join('')}<span class="sports-week-photo-label">Previous sports weeks</span></div><div class="sports-week-controls"><div class="sports-week-dots" aria-label="Choose a photograph">${photos.map((_,i)=>`<button type="button" data-sports-dot="${i}" aria-label="Show photograph ${i+1} of ${photos.length}" ${i?'':'aria-current="true"'}></button>`).join('')}</div><span class="sports-week-counter" aria-live="off">1 / ${photos.length}</span><div class="sports-week-buttons"><button type="button" data-sports-action="previous" aria-label="Previous sports week photograph">Previous</button><button type="button" data-sports-action="pause">Pause</button><button type="button" data-sports-action="next" aria-label="Next sports week photograph">Next</button></div></div></div></section>`;
}

export function mountSportsWeek(root){
  if(!root)return()=>{};
  let countdownTimer;
  const clock=root.querySelector('[data-countdown-clock]'),clockHeading=root.querySelector('[data-countdown-heading]'),clockUnits=[...root.querySelectorAll('[data-countdown-unit]')];
  function updateCountdown(){
    const values=sportsWeekCountdown();
    clockUnits.forEach(unit=>{const value=String(values[unit.dataset.countdownUnit]).padStart(2,'0');if(unit.textContent!==value)unit.textContent=value;});
    clockHeading.textContent=values.started?'Sports Week has begun':'Starts in';
    clock.setAttribute('aria-label',values.started?'Sports Week has begun':`${values.days} days, ${values.hours} hours, ${values.minutes} minutes and ${values.seconds} seconds until Sports Week begins`);
    if(values.started&&countdownTimer)clearInterval(countdownTimer);
    return values.started;
  }
  if(!updateCountdown())countdownTimer=setInterval(updateCountdown,1000);
  const slides=[...root.querySelectorAll('[data-sports-index]')],dots=[...root.querySelectorAll('[data-sports-dot]')];
  const pauseButton=root.querySelector('[data-sports-action="pause"]'),counter=root.querySelector('.sports-week-counter');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let index=0,paused=motion.matches,hovered=false,focused=false;
  const loadImage=i=>{const img=slides[i].querySelector('img');if(img.dataset.src){img.src=img.dataset.src;delete img.dataset.src;}};
  function draw(next){
    index=(next+slides.length)%slides.length;
    loadImage(index);loadImage((index+1)%slides.length);
    slides.forEach((slide,i)=>{slide.hidden=i!==index;});
    dots.forEach((dot,i)=>{if(i===index)dot.setAttribute('aria-current','true');else dot.removeAttribute('aria-current');});
    counter.textContent=`${index+1} / ${slides.length}`;
    pauseButton.textContent=paused?'Play':'Pause';pauseButton.setAttribute('aria-label',paused?'Play sports week slideshow':'Pause sports week slideshow');
  }
  const click=event=>{const button=event.target.closest('button');if(!button||!root.contains(button))return;if(button.dataset.sportsDot!==undefined)draw(Number(button.dataset.sportsDot));else if(button.dataset.sportsAction==='next')draw(index+1);else if(button.dataset.sportsAction==='previous')draw(index-1);else if(button.dataset.sportsAction==='pause'){paused=!paused;if(!paused){hovered=false;focused=false;}draw(index);}};
  const enter=()=>hovered=true,leave=()=>hovered=false,focus=()=>focused=true,blur=event=>focused=root.contains(event.relatedTarget);
  const motionChange=()=>{if(motion.matches){paused=true;draw(index);}};
  root.addEventListener('click',click);root.addEventListener('pointerenter',enter);root.addEventListener('pointerleave',leave);root.addEventListener('focusin',focus);root.addEventListener('focusout',blur);motion.addEventListener('change',motionChange);
  draw(0);
  const timer=setInterval(()=>{if(!paused&&!hovered&&!focused&&!document.hidden)draw(index+1);},5000);
  return()=>{clearInterval(timer);clearInterval(countdownTimer);root.removeEventListener('click',click);root.removeEventListener('pointerenter',enter);root.removeEventListener('pointerleave',leave);root.removeEventListener('focusin',focus);root.removeEventListener('focusout',blur);motion.removeEventListener('change',motionChange);};
}
