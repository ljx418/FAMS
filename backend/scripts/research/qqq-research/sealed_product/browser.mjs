import { writeFileSync } from 'node:fs'
export async function launchBrowser(){
 writeFileSync('/work/fonts.conf','<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>/usr/share/fonts</dir><cachedir>/work/font-cache</cachedir></fontconfig>')
 const {chromium}=await import('/work/browser-modules/playwright/index.mjs')
 return chromium.launch({executablePath:'/work/headless-shell/chrome-headless-shell-linux64/chrome-headless-shell',headless:true,env:{...process.env,FONTCONFIG_FILE:'/work/fonts.conf'},args:['--no-sandbox','--disable-dev-shm-usage','--single-process','--no-zygote','--renderer-process-limit=1','--disable-gpu','--disable-software-rasterizer','--num-raster-threads=1']})
}
