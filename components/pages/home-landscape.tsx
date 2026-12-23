import { memo } from "react";

/**
 * A small, static cut-paper landscape. CSS switches the light with the window,
 * and turns it to evening once the day is finished (`data-home-finished` on the
 * summary, home.css): `.home-evening` fades in and `.home-sun` goes down.
 */
export const HomeLandscape = memo(function HomeLandscape() {
  return (
    <svg aria-hidden="true" className="home-landscape" viewBox="0 0 480 120" preserveAspectRatio="xMaxYMid slice">
      <defs>
        <linearGradient id="home-sky" x2="0" y2="1">
          <stop stopColor="light-dark(#a5d9dd,#1c304c)" />
          <stop offset=".68" stopColor="light-dark(#fff0cb,#77618a)" />
        </linearGradient>
        <linearGradient id="home-lake" x2="0" y2="1">
          <stop stopColor="light-dark(#c9e6d8,#546882)" />
          <stop offset="1" stopColor="light-dark(#79bfbc,#293f60)" />
        </linearGradient>
        <linearGradient id="home-dusk" x2="0" y2="1">
          <stop stopColor="light-dark(#7d6f9c,#0c1526)" />
          <stop offset=".45" stopColor="light-dark(#e59a86,#2b2c52)" />
          <stop offset=".68" stopColor="light-dark(#ffd59a,#6b4a72)" />
        </linearGradient>
        <path id="home-fir" d="M0 0l-5 16 3-1-6 12 4-2-7 13 6-2-9 14 12-2v7h4v-7l12 2-8-14 5 2-7-13 4 2-6-12 3 1Z" />
        <g id="home-grove">
          <use href="#home-fir" transform="translate(0 20) scale(.64)" />
          <use href="#home-fir" transform="translate(10 8) scale(.87)" />
          <use href="#home-fir" transform="translate(20 24) scale(.58)" />
          <use href="#home-fir" transform="translate(31 0)" />
        </g>
      </defs>
      <path fill="url(#home-sky)" d="M0 0h480v120H0z" />
      <g className="home-evening">
        <path fill="url(#home-dusk)" d="M0 0h480v120H0z" />
        <path fill="none" stroke="light-dark(#fff6df,#fdf3dc)" strokeWidth="1.6" strokeLinecap="round" d="M176 14h.01M214 27h.01M243 9h.01M268 20h.01M346 12h.01M377 25h.01M401 8h.01M428 19h.01M455 11h.01" />
      </g>
      <g className="home-sun" fill="light-dark(#ffbc60,#ffeed1)">
        <circle cx="300" cy="43" r="34" opacity=".18" />
        <circle cx="300" cy="43" r="24" />
      </g>
      <path fill="light-dark(#fff9e4,#afa1c4)" opacity=".7" d="M115 34h97l-19-3q-11-12-24-3l-14 1-9 3Zm203-10h81l-24-2q-7-7-17-2l-16 1Zm-72 25h62l-35-3Z" />
      <path fill="light-dark(#94bbc1,#54577a)" d="M0 79l137-29 35 10 49-22 26 17 16-4 39 14 35-22 20 6 45-30 78 33v36H0Z" />
      <path fill="light-dark(#f7f4e1,#b4afca)" d="M192 51l29-13 26 17-21-9-5 3-6-4Zm178-11 32-21 27 12-20-4 4 6-14-7-12 10 1-5Z" />
      <path fill="light-dark(#629d9e,#3e4b6c)" d="M0 50l127-8 29 14 20-3 37 12 23-5 45 14 48-10 26-12 24 4 43-19 58 3v46H0Z" />
      <path fill="url(#home-lake)" d="M0 79h480v41H0z" />
      <path fill="light-dark(#fff2bc,#dcc8cc)" d="M267 81h66l-44 2Zm16 5h34l-24 2Zm7 6h33l-14 1h-28Zm5 6h14l-20 2Zm-27 8h37l-10 1Zm55-17h13l-10 1Z" />
      <g fill="light-dark(#337c79,#263c58)">
        <path d="M0 58l151 1 53 15 25 1 39 9H0Zm480-17-71 19-27 12-32 6-25 9h155Z" />
        <use href="#home-grove" transform="translate(370 53) scale(.46)" />
        <use href="#home-grove" transform="translate(391 38) scale(.62)" />
        <use href="#home-grove" transform="translate(184 57) scale(.38)" />
      </g>
      <g fill="light-dark(#154f50,#132a43)">
        <path d="M480 68l-81 18-30 12-43 4 29 2-40 7-39 9h204ZM0 71l165 13 34 11 44 7-40 3 59 15H0Z" />
        <use href="#home-grove" transform="translate(145 52) scale(.8)" />
        <use href="#home-grove" transform="translate(190 76) scale(.43)" />
        <use href="#home-grove" transform="translate(368 65) scale(.63)" />
        <use href="#home-grove" transform="translate(399 39)" />
        <use href="#home-grove" transform="translate(433 4) scale(1.55)" />
      </g>
      <g className="home-evening">
        {/* The hills and the water in evening light, and someone home by the lake. */}
        <path fill="light-dark(#3a2a5a,#0a1022)" opacity=".34" d="M0 50l127-8 29 14 20-3 37 12 23-5 45 14 48-10 26-12 24 4 43-19 58 3v80H0Z" />
        <path fill="light-dark(#3b2c3f,#0c1626)" d="M338 102v-9l9-7 9 7v9Z" />
        <path fill="#ffd27a" d="M344.5 94.5h5V99h-5Z" />
        <path fill="none" stroke="#ffd27a" strokeWidth="1.2" strokeLinecap="round" opacity=".55" d="M318 96h13m-9 3h6" />
      </g>
      <path fill="none" stroke="light-dark(#245861,#ffeede)" strokeWidth="1.5" strokeLinecap="round" d="M233 22q5 0 7 4 2-5 8-6m-31-4q4 0 6 3 2-4 5-4m22 16q3 0 5 2 1-3 5-4" />
    </svg>
  );
});
