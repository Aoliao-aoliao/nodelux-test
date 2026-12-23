#!/usr/bin/env bash
# 装一个独立的二维码识别程序，用来确认页面上的二维码真的能扫
sudo apt-get install -y -qq zbar-tools >/dev/null 2>&1 || { sudo apt-get update -qq >/dev/null 2>&1; sudo apt-get install -y -qq zbar-tools >/dev/null 2>&1; }
command -v zbarimg >/dev/null || echo "SEED 没装上 zbarimg"
