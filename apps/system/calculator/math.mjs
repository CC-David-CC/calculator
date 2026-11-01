// A small arithmetic parser; expressions never execute as JavaScript.
export function calculate(expression,{degrees=false,ans=0}={}){
 if(typeof expression!=='string'||expression.length>512)throw Error('Expression is too long.');
 const tokens=[];let position=0;
 while(position<expression.length){
  const rest=expression.slice(position),white=/^\s+/.exec(rest),number=/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest),name=/^[a-zA-Z]+/.exec(rest);
  if(white){position+=white[0].length;continue;}
  const token=number?.[0]||name?.[0]||(/^[()+\-*/%^]/.test(rest)?rest[0]:null);
  if(!token)throw Error('Use numbers, operators, and the listed functions.');tokens.push(token);position+=token.length;if(tokens.length>128)throw Error('Expression is too long.');
 }
 let i=0;const finite=x=>{if(!Number.isFinite(x))throw Error('Result is not a finite real number.');return x;},radians=x=>degrees?x/180*Math.PI:x,angle=x=>degrees?x*180/Math.PI:x;
 // JavaScript returns a large finite approximation at a tangent pole. Detect
 // exactly represented odd quarter turns without rounding nearby inputs to one.
 const tangent=x=>{const pole=degrees?Math.abs(x%180)===90:Number.isSafeInteger(x/Math.PI-0.5);if(pole)throw Error('Tangent is undefined at this angle.');return Math.tan(radians(x));};
 const functions={sin:x=>Math.sin(radians(x)),cos:x=>Math.cos(radians(x)),tan:tangent,asin:x=>angle(Math.asin(x)),acos:x=>angle(Math.acos(x)),atan:x=>angle(Math.atan(x)),sqrt:Math.sqrt,ln:Math.log,log:Math.log10,abs:Math.abs,exp:Math.exp};
 function primary(){
  const token=tokens[i++];if(token==='('){const value=sum();if(tokens[i++]!==')')throw Error('Missing closing parenthesis.');return value;}
  if(!token)throw Error('Enter a complete expression.');
  if(/^(?:\d|\.)/.test(token))return finite(Number(token));
  const name=token.toLowerCase();if(name==='pi')return Math.PI;if(name==='e')return Math.E;if(name==='ans')return finite(ans);
  if(Object.hasOwn(functions,name)){if(tokens[i++]!=='(')throw Error('Use parentheses after '+name+'.');const value=sum();if(tokens[i++]!==')')throw Error('Missing closing parenthesis.');return finite(functions[name](value));}
  throw Error('Unknown function or constant: '+token+'.');
 }
 function power(){const left=primary();return tokens[i]==='^'?(i++,finite(left**unary())):left;}
 function unary(){if(tokens[i]==='+'){i++;return unary();}if(tokens[i]==='-'){i++;return -unary();}return power();}
 function product(){let value=unary();while(['*','/','%'].includes(tokens[i])){const op=tokens[i++],right=unary();value=finite(op==='*'?value*right:op==='/'?value/right:value%right);}return value;}
 function sum(){let value=product();while(['+','-'].includes(tokens[i])){const op=tokens[i++],right=product();value=finite(op==='+'?value+right:value-right);}return value;}
 const result=sum();if(i!==tokens.length)throw Error('Check the operators and parentheses.');if(!Number.isFinite(result))throw Error('Result is not a finite real number.');return Object.is(result,-0)?0:result;
}
