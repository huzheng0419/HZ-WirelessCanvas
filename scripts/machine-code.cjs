#!/usr/bin/env node
'use strict';

const { getMachineInfo } = require('../electron/license.cjs');

const info = getMachineInfo();
console.log(info.machineCode);
