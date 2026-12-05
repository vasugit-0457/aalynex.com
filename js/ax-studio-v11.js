/* Studio V11 shell enhancement. No network, storage, data mutation or workflow overrides. */
(function () {
  'use strict';
  const roles = ['creator', 'freelancer'];
  const labels = {
    creator: {home:'Overview',new:'Post / Manage',projects:'My Projects',browse:'Browse Freelancers',chat:'Messages',payment:'Payments',rate:'Rate Freelancer',profile:'Profile',settings:'Settings',managed:'Managed Editing',contentai:'AI Ideas & Scripts',aisuggest:'AI Ideas & Scripts',analyzer:'AI Channel Analyzer',thumbnail:'AI Thumbnail Maker'},
    freelancer:{home:'Overview',browse:'Browse Projects',ongoing:'Ongoing Work',chat:'Messages',negotiate:'Negotiate',upload:'Upload Work',earnings:'Earnings',profile:'My Profile',settings:'Settings'}
  };
  function init(role) {
    const p = role[0], screen = document.getElementById('screen-'+role);
    const sidebar = document.getElementById(p+'-sidebar');
    const button = document.getElementById(p+'-hamburger');
    const main = document.getElementById(p+'-main');
    const crumb = document.getElementById(p+'-studio-page');
    if (!screen || !sidebar || !button || !main || !crumb) return;
    function sync() {
      const open = sidebar.classList.contains('mobile-open') && screen.classList.contains('active');
      button.setAttribute('aria-expanded',String(open));
      button.setAttribute('aria-label',open?'Close workspace menu':'Open workspace menu');
      sidebar.inert = !open;
      const page = role === 'creator' ?
        (typeof currentCreatorPage !== 'undefined' ? currentCreatorPage : 'home') :
        (typeof currentFreelancerPage !== 'undefined' ? currentFreelancerPage : 'home');
      const name = labels[role][page] || 'Workspace';
      if (crumb.textContent !== name) crumb.textContent = name;
    }
    const observer = new MutationObserver(sync);
    observer.observe(sidebar,{attributes:true,attributeFilter:['class']});
    observer.observe(screen,{attributes:true,attributeFilter:['class']});
    observer.observe(main,{childList:true});
    screen.addEventListener('click',function(e){
      if (e.target.closest('.bottom-nav .bn-item') && sidebar.classList.contains('mobile-open')) closeSidebar(role);
      if (e.target.closest('.nav-item,.bn-item')) queueMicrotask(sync);
    });
    sidebar.querySelectorAll('.nav-item,.sb-logout').forEach(el=>{
      if (!el.hasAttribute('tabindex')) el.tabIndex=0;
      if (!el.hasAttribute('role')) el.setAttribute('role','button');
      el.addEventListener('keydown',e=>{
        if(e.target===el && (e.key==='Enter'||e.key===' ')){e.preventDefault();el.click();button.focus();}
      });
    });
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape' && screen.classList.contains('active') && sidebar.classList.contains('mobile-open')){
        closeSidebar(role);button.focus();
      }
    });
    sync();
  }
  function start(){roles.forEach(init);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();

/* Shared account settings — existing public policy routes; no account mutation. */
function axStudioAccountSettings() {
  return `<div class="page-head"><h2>Settings</h2><p>Manage your account information and review Aalynex policies.</p></div>
  <section class="ax-account-settings" aria-label="Account and legal settings">
    <div class="ax-account-settings-head"><h3>Account &amp; privacy</h3><p>Understand how your account and personal information are handled.</p></div>
    <a class="ax-account-setting-row" href="/privacy.html" target="_blank" rel="noopener"><span><strong>Privacy Policy</strong><small>Learn how Aalynex collects, uses and protects your information.</small></span><span aria-hidden="true">&#8599;</span></a>
    <a class="ax-account-setting-row" href="/terms.html" target="_blank" rel="noopener"><span><strong>Terms of Service</strong><small>Read the terms that apply when using Aalynex.</small></span><span aria-hidden="true">&#8599;</span></a>
    <a class="ax-account-setting-row" href="/community-guidelines.html" target="_blank" rel="noopener"><span><strong>Community Guidelines</strong><small>Review the standards for working with others on the platform.</small></span><span aria-hidden="true">&#8599;</span></a>
  </section>
  <section class="ax-account-settings ax-account-danger" aria-label="Account deletion">
    <div class="ax-account-settings-head"><h3>Delete account</h3><p>Request deletion of your account and associated personal data. Email verification is required. Unresolved projects or required financial records may need review.</p></div>
    <a class="ax-account-setting-row" href="/delete-account.html" target="_blank" rel="noopener"><span><strong>Request account deletion</strong><small>Open the existing verified request form. Your account is not deleted by opening this page.</small></span><span aria-hidden="true">&#8599;</span></a>
  </section>`;
}
