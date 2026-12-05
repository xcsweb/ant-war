/* 《蚂蚁战争：六巢争霸》数值配置。所有规则与 AI 共用。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AntConfig = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  return {
    world: { width: 1400, height: 2200 },
    match: {
      maxSeconds: 480,
      frenzyAt: 360,
      frenzyIncomeMultiplier: 1.75,
      frenzyNestDamageMultiplier: 1.5,
      captureSeconds: 3.2,
      captureRadius: 92,
      contestRadius: 105,
      firstCaptureBonus: 40,
      startHoney: 300,
      baseIncomePerSecond: 2.2,
      resourceIncomePerSecond: 0.9,
      ranchIncomePerSecond: 0.75,
      startingPop: 10,
      initialPopCap: 30,
      upgradedPopCap: 50,
      nestUpgradeSpeedMultiplier: 1.15,
      nestUpgradeCost: 180,
      nestUpgradeTime: 8,
      towerCost: 90,
      towerUpgradeCost: 110,
      ranchCost: 70,
      buildTime: 3,
      towerHp: 520,
      towerRange: 165,
      towerDamage: 24,
      towerInterval: 1.05,
      towerUpgradeHp: 850,
      towerUpgradeDamage: 38,
      nestHp: 2200,
      nestRange: 190,
      nestDamage: 30,
      nestInterval: 1.25,
      nestArmor: 0.18,
      selectionRadius: 22,
      maxSelection: 80
    },
    colors: {
      blue: '#55d8c2',
      blueDark: '#1b8f91',
      red: '#ff7d79',
      redDark: '#b93e55',
      neutral: '#a99b86',
      honey: '#ffd45c',
      soil: '#3b2b35',
      soilLight: '#58404a',
      outline: '#241a25'
    },
    players: [
      { id: 0, name: '你', short: 'P1', team: 0, ai: false, x: 250, y: 1880, color: '#54d7c3', badge: 'leaf' },
      { id: 1, name: '青柠', short: 'P2', team: 0, ai: true, x: 700, y: 1980, color: '#8cdf72', badge: 'drop' },
      { id: 2, name: '小蓝', short: 'P3', team: 0, ai: true, x: 1150, y: 1880, color: '#65b9ff', badge: 'star' },
      { id: 3, name: '红椒', short: 'P4', team: 1, ai: true, x: 250, y: 320, color: '#ff806f', badge: 'leaf' },
      { id: 4, name: '莓果', short: 'P5', team: 1, ai: true, x: 700, y: 220, color: '#ff9f62', badge: 'drop' },
      { id: 5, name: '紫晶', short: 'P6', team: 1, ai: true, x: 1150, y: 320, color: '#d58cff', badge: 'star' }
    ],
    units: {
      soldier: {
        id: 'soldier', name: '兵蚁', icon: '兵', cost: 40, pop: 1, hp: 105, damage: 13,
        range: 24, speed: 66, radius: 12, interval: 0.78, train: 1.25, aggro: 175,
        desc: '廉价近战 · 数量主力', color: '#f2b35d'
      },
      archer: {
        id: 'archer', name: '箭蚁', icon: '箭', cost: 70, pop: 1, hp: 68, damage: 15,
        range: 138, speed: 58, radius: 11, interval: 1.15, train: 1.8, aggro: 205,
        projectile: true, desc: '远程输出 · 生命脆弱', color: '#9be36d'
      },
      major: {
        id: 'major', name: '巨首蚁', icon: '巨', cost: 150, pop: 3, hp: 390, damage: 31,
        range: 28, speed: 43, radius: 17, interval: 1.25, train: 3.2, aggro: 175,
        desc: '高生命前排 · 攻坚', color: '#ef795d'
      },
      acid: {
        id: 'acid', name: '酸蚁', icon: '酸', cost: 110, pop: 2, hp: 88, damage: 23,
        range: 128, speed: 53, radius: 12, interval: 1.55, train: 2.4, aggro: 200,
        projectile: true, splash: 38, buildingBonus: 1.8, desc: '酸液溅射 · 克制哨塔', color: '#b6e85c'
      },
      medic: {
        id: 'medic', name: '医护蚁', icon: '医', cost: 90, pop: 2, hp: 76, damage: 0,
        range: 108, speed: 59, radius: 11, interval: 1.05, train: 2.1, aggro: 145,
        heal: 19, desc: '治疗友军 · 自身脆弱', color: '#79e5d5'
      },
      bomber: {
        id: 'bomber', name: '爆裂蚁', icon: '爆', cost: 85, pop: 2, hp: 72, damage: 165,
        range: 30, speed: 76, radius: 12, interval: 1, train: 2.6, aggro: 190,
        splash: 78, suicide: true, buildingBonus: 1.5, desc: '近身范围爆炸 · 一次性', color: '#ffcf57'
      }
    },
    build: {
      ranch: { name: '蚜虫牧场', cost: 70, desc: '蜜露产出 +0.75/秒' },
      tower: { name: '酸液哨塔', cost: 90, desc: '自动攻击附近敌军' }
    },
    ai: {
      thinkInterval: 0.65,
      decisionInterval: 2.2,
      expandThreshold: 7,
      attackArmy: 13,
      attackAfterSeconds: 150,
      defenseRadius: 330,
      resourceDefenseRadius: 210
    },
    input: {
      tapPixels: 9,
      longPressMs: 240,
      minZoom: 0.48,
      maxZoom: 1.05,
      defaultZoom: 0.72
    }
  };
});
