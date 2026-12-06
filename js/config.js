/* 《蚂蚁战争：六巢争霸》数值配置。所有规则与 AI 共用。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AntConfig = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const levels = [
    { tier: 1, name: '初级蚁巢', nestHp: 2400, smallHp: 720, upgradeCost: 0, upgradeTime: 0 },
    { tier: 2, name: '中级蚁巢', nestHp: 3200, smallHp: 1050, upgradeCost: 150, upgradeTime: 6 },
    { tier: 3, name: '高级蚁巢', nestHp: 4200, smallHp: 1450, upgradeCost: 220, upgradeTime: 9 }
  ];

  return {
    world: { width: 2400, height: 3600 },
    match: {
      maxSeconds: 600,
      frenzyAt: 420,
      frenzyIncomeMultiplier: 1.6,
      frenzyNestDamageMultiplier: 1.5,
      captureSeconds: 3.2,
      captureRadius: 92,
      contestRadius: 105,
      hiveCaptureSeconds: 5,
      hiveTier: 1,
      hiveMaxQueue: 4,
      autoTrain: true,
      autoTrainInterval: 0.65,
      maxQueuePerSource: 5,
      startHoney: 360,
      baseIncomePerSecond: 2.2,
      resourceIncomePerSecond: 1.15,
      startingPop: 8,
      initialPopCap: 90,
      selectionRadius: 22,
      maxSelection: 100,
      maxQueuePerPlayer: 48,
      smallNestCost: 110,
      smallNestBuildTime: 4,
      levels,
      nestRange: 190,
      nestDamage: 26,
      nestInterval: 1.25,
      nestArmor: 0.18,
      gateCosts: [100, 130, 150, 170, 140, 160, 180, 160]
    },
    colors: {
      honey: '#ffd45c', outline: '#1d1524', soil: '#51465f', soilDark: '#292235',
      neutral: '#a99b86', blue: '#55d8c2', red: '#ff7d79'
    },
    players: [
      { id: 0, name: '琥珀巢', short: '琥', team: 0, ai: false, x: 360, y: 3150, color: '#58d9c2', dark: '#1d8d86', trait: 'round' },
      { id: 1, name: '青叶巢', short: '青', team: 0, ai: true, x: 1200, y: 3300, color: '#9cdf72', dark: '#4c963f', trait: 'long' },
      { id: 2, name: '蓝晶巢', short: '蓝', team: 0, ai: true, x: 2040, y: 3150, color: '#69b9ff', dark: '#326ea9', trait: 'double' },
      { id: 3, name: '赤砂巢', short: '赤', team: 1, ai: true, x: 2040, y: 450, color: '#ff806f', dark: '#aa3e43', trait: 'mandible' },
      { id: 4, name: '莓果巢', short: '莓', team: 1, ai: true, x: 1200, y: 300, color: '#ffad66', dark: '#b76538', trait: 'round' },
      { id: 5, name: '紫晶巢', short: '紫', team: 1, ai: true, x: 360, y: 450, color: '#d58cff', dark: '#7949a9', trait: 'double' }
    ],
    // 每个势力恰好初/中/高三种。type 复用战斗原型，tier 是该势力内的解锁阶位。
    factions: [
      { id: 0, title: '琥珀军团', avatar: 'assets/art/avatars/faction-0.webp', roster: [
        { type: 'soldier', tier: 1, name: '兵蚁' }, { type: 'archer', tier: 2, name: '箭蚁' }, { type: 'major', tier: 3, name: '巨首蚁' }
      ] },
      { id: 1, title: '青叶军团', avatar: 'assets/art/avatars/faction-1.webp', roster: [
        { type: 'soldier', tier: 1, name: '青叶蚁' }, { type: 'acid', tier: 2, name: '酸液蚁' }, { type: 'bomber', tier: 3, name: '爆腹蚁' }
      ] },
      { id: 2, title: '蓝晶军团', avatar: 'assets/art/avatars/faction-2.webp', roster: [
        { type: 'archer', tier: 1, name: '晶箭蚁' }, { type: 'medic', tier: 2, name: '医护蚁' }, { type: 'major', tier: 3, name: '蓝甲巨蚁' }
      ] },
      { id: 3, title: '赤砂军团', avatar: 'assets/art/avatars/faction-3.webp', roster: [
        { type: 'soldier', tier: 1, name: '赤颚蚁' }, { type: 'major', tier: 2, name: '砂甲蚁' }, { type: 'acid', tier: 3, name: '熔酸蚁' }
      ] },
      { id: 4, title: '莓果军团', avatar: 'assets/art/avatars/faction-4.webp', roster: [
        { type: 'archer', tier: 1, name: '莓弓蚁' }, { type: 'medic', tier: 2, name: '叶医蚁' }, { type: 'bomber', tier: 3, name: '果爆蚁' }
      ] },
      { id: 5, title: '紫晶军团', avatar: 'assets/art/avatars/faction-5.webp', roster: [
        { type: 'bomber', tier: 1, name: '火花蚁' }, { type: 'acid', tier: 2, name: '紫酸蚁' }, { type: 'major', tier: 3, name: '晶角巨蚁' }
      ] }
    ],
    units: {
      soldier: {
        id: 'soldier', name: '兵蚁', icon: '兵', cost: 40, pop: 1, hp: 110, damage: 14,
        range: 25, speed: 68, radius: 12, interval: 0.78, train: 1.25, aggro: 175,
        desc: '廉价近战 · 数量主力', color: '#f2b35d', glyph: '兵'
      },
      archer: {
        id: 'archer', name: '箭蚁', icon: '箭', cost: 70, pop: 1, hp: 72, damage: 16,
        range: 142, speed: 59, radius: 11, interval: 1.12, train: 1.8, aggro: 205,
        projectile: true, desc: '远程输出 · 生命脆弱', color: '#9be36d', glyph: '弓'
      },
      major: {
        id: 'major', name: '巨首蚁', icon: '巨', cost: 150, pop: 3, hp: 400, damage: 32,
        range: 29, speed: 44, radius: 17, interval: 1.25, train: 3.2, aggro: 175,
        desc: '高生命前排 · 攻坚', color: '#ef795d', glyph: '巨'
      },
      acid: {
        id: 'acid', name: '酸蚁', icon: '酸', cost: 110, pop: 2, hp: 92, damage: 24,
        range: 130, speed: 54, radius: 12, interval: 1.5, train: 2.4, aggro: 200,
        projectile: true, splash: 38, buildingBonus: 1.8, desc: '酸液溅射 · 攻坚', color: '#b6e85c', glyph: '酸'
      },
      medic: {
        id: 'medic', name: '医护蚁', icon: '医', cost: 90, pop: 2, hp: 80, damage: 0,
        range: 112, speed: 60, radius: 11, interval: 1.05, train: 2.1, aggro: 145,
        heal: 20, desc: '治疗友军 · 自身脆弱', color: '#79e5d5', glyph: '医'
      },
      bomber: {
        id: 'bomber', name: '爆裂蚁', icon: '爆', cost: 95, pop: 2, hp: 82, damage: 66,
        range: 34, speed: 70, radius: 12, interval: 2.4, train: 2.8, aggro: 190,
        splash: 62, suicide: true, fuse: 0.85, buildingBonus: 1.35, desc: '近身预警后范围爆炸 · 一次性', color: '#ffcf57', glyph: '爆'
      }
    },
    ai: {
      thinkInterval: 0.65,
      decisionInterval: 2.2,
      expandThreshold: 7,
      attackArmy: 14,
      attackAfterSeconds: 160,
      defenseRadius: 360,
      resourceDefenseRadius: 230
    },
    input: {
      tapPixels: 10,
      longPressMs: 240,
      minZoom: 0.42,
      maxZoom: 1.15,
      defaultZoom: 0.62
    }
  };
});
