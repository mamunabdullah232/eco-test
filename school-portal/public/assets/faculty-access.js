
export function facultyPasswordForm(){
  return `<section class="container content-space"><form class="faculty-access-card" id="facultyAccessForm"><p class="eyebrow">Faculties</p><h2>Password required</h2><p>Enter the faculty password to view the faculty list and profiles.</p><label for="facultyPassword">Password</label><input id="facultyPassword" name="password" type="password" autocomplete="current-password" maxlength="256" required><p id="facultyAccessError" class="form-error" role="alert"></p><button class="button" type="submit">Unlock faculty list</button></form></section>`;
}

export function bindFacultyPasswordForm(site,onUnlock){
  const form=document.getElementById('facultyAccessForm');
  form.onsubmit=async event=>{
    event.preventDefault();const button=form.querySelector('button'),error=document.getElementById('facultyAccessError');button.disabled=true;error.textContent='';
    try{
      const password=form.elements.password.value;form.elements.password.value='';
      const response=await fetch('/api/faculty-unlock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password}),cache:'no-store'});
      const data=await response.json();if(!response.ok)throw Error(data.error||'Could not unlock the faculty list. Please try again.');
      site.faculty=data.faculty;site.facultyLocked=false;onUnlock();
    }catch(failure){error.textContent=failure.message;form.elements.password.value='';form.elements.password.focus();}
    finally{button.disabled=false;}
  };
}
