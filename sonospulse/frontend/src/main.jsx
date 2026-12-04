import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import Guest from './components/Guest.jsx';
import './index.css';

// 2.21: a party guest (QR code → ?party=<token>) only gets the small wish page, never the app itself
const party = new URLSearchParams(window.location.search).get('party');

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {party ? <Guest token={party} /> : <App />}
  </React.StrictMode>,
);

// PWA: service workers need a secure context (HTTPS ingress or localhost).
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
}
