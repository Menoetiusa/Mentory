import test from 'node:test';
import assert from 'node:assert/strict';
import {BoardRenderer} from '../public/board.js';
import {encodeWidgetState} from '../public/widget-shell.js';

test('JSON 状态保留有效值，拒绝循环、不可克隆或会损失的字段',()=>{
  const valid={a:[0,true,false,null,'',-0.5],controls:Object.create(null)};
  assert.equal(encodeWidgetState(valid),JSON.stringify(valid));
  const cycle={};cycle.self=cycle;
  for(const value of [cycle,undefined,()=>1,1n,NaN,Infinity,-Infinity,new Map(),new Date(),{toJSON:()=>1}]){
    assert.equal(encodeWidgetState({nested:[value]}),null);
  }
});

test('宿主校验 iframe、令牌、回执编号和内容后才接受状态',()=>{
  const source={},item={frame:{contentWindow:source},widget:{state:{old:true}}};
  const captures=[];
  const host={frames:new Map([['live',item]]),measure(){},
    captureRequests:new Map([['current',(_,value)=>!captures.length && captures.push(value)]])};
  const state={inputs:{},app:{w:0.5},observation:{version:2,controls:{},readouts:{}}};
  const send=(overrides={},sender=source)=>BoardRenderer.prototype.handleMessage.call(host,{source:sender,
    data:{type:'mindalong:widget',token:'live',event:'captured',requestId:'current',state,...overrides}});
  send({},{});send({token:'expired'});send({requestId:'old'});
  send({state:{...state,observation:{}}});
  send({state:{...state,app:{w:1n}}});
  send({event:'state',state:{...state,app:{w:NaN}}});
  assert.deepEqual(item.widget.state,{old:true});
  assert.deepEqual(captures,[]);
  send();
  send({state:{...state,app:{w:0.8}}});
  assert.deepEqual(captures,[state]);
  assert.deepEqual(item.widget.state,state);
});
