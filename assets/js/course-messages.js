(function(root){
'use strict';
const legacySlug='o-raio-x-da-negociacao';
const legacy=`Olá, {nome}. Tudo bem?

Passando para reforçar a sua participação no treinamento {curso}.

Sua participação já está confirmada para a turma de {data} às {horario}.

Para melhor aproveitamento, recomendamos que você acompanhe a apresentação pelo computador, acessando o site abaixo:

https://grupojorlaninforma.online

O acesso à videochamada será pelo link:

{link_reuniao}

Peço que acesse alguns minutos antes do horário marcado para evitar atrasos.

Qualquer problema de conexão, favor me informar por aqui.

Obrigado.`;
const standard=`Olá, {nome}. Tudo bem?

Lembrando da sua participação no treinamento {curso}, no dia {data}, às {horario}.

Acesse a reunião pelo link:
{link_reuniao}

Entre alguns minutos antes do horário marcado. Qualquer dificuldade de acesso, me avise por aqui.

Obrigado.`;
const fields=['nome','curso','data','horario','link_reuniao'];
function defaultTemplate(course){return course?.slug===legacySlug?legacy:standard}
function templateFor(course){return course?.whatsapp_template?.trim()?course.whatsapp_template:defaultTemplate(course)}
function validate(template){
  if(String(template).length>10000)throw new Error('A mensagem deve ter no máximo 10.000 caracteres.');
  for(const match of String(template).matchAll(/\{([^{}]+)\}/g)){
    if(!fields.includes(match[1]))throw new Error('Campo desconhecido na mensagem: '+match[0]);
  }
  return template;
}
function render(template,values){
  validate(template);
  // One pass: braces inside a participant name or course name are literal data.
  return String(template).replace(/\{(nome|curso|data|horario|link_reuniao)\}/g,(_,key)=>String(values[key]??''));
}
const api=Object.freeze({defaultTemplate,templateFor,validate,render});
if(typeof module==='object'&&module.exports)module.exports=api;
else root.TrainingCourseMessages=api;
})(typeof window==='object'?window:globalThis);
