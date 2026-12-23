// Hold a song, album, playlist … (or tap the dots) – the same menu everywhere.
import { useEffect, useState } from 'react';
import { allRooms } from '../lib/rooms.js';
import { Sheet } from './Controls.jsx';
import { Chevron, Play, PlayNext, Plus, Speaker } from './Icons.jsx';
import { KIND, isContainer } from './MusicParts.jsx';
import { ActionRow, Cover, Lamp } from './ui.jsx';

export default function ItemMenu({ item, state, onClose, onAction, onPlayIn }) {
  const [rooms, setRooms] = useState(false);
  useEffect(() => { if (item) setRooms(false); }, [item]);
  if (!item) return null;
  const sonos = item.service === 'sonos';
  const act = (a) => { onClose(); onAction(a, item); };
  return (
    <Sheet open onClose={onClose} title={rooms ? 'In welchem Raum?' : item.title}>
      {!rooms && (
        <div className="mb-2 flex items-center gap-3 border-b border-line pb-4">
          <Cover src={item.cover} size="h-14 w-14" round={item.kind === 'artist'} />
          <p className="min-w-0 truncate text-body text-fg-2">{[KIND[item.kind], item.subtitle].filter(Boolean).join(' · ')}</p>
        </div>
      )}
      {!rooms ? (
        <>
          {!item.folder && <ActionRow icon={<Play size={20} />} onClick={() => act('play')}>Jetzt abspielen</ActionRow>}
          {!sonos && <ActionRow icon={<PlayNext size={20} />} onClick={() => act('next')}>Als Nächstes</ActionRow>}
          {!sonos && <ActionRow icon={<Plus size={20} />} onClick={() => act('add')}>Ans Ende der Liste</ActionRow>}
          {!item.folder && <ActionRow icon={<Speaker size={20} />} onClick={() => setRooms(true)}>In anderem Raum spielen</ActionRow>}
          {isContainer(item) && <ActionRow icon={<Chevron size={20} className="-rotate-90" />} onClick={() => act('open')}>Öffnen</ActionRow>}
          {item.folder && <p className="py-2 text-body text-fg-2">Das ist ein Ordner, Sonos kann ihn nicht abspielen. Speichere in der Sonos-App ein Album oder eine Playlist daraus als Favorit.</p>}
        </>
      ) : allRooms(state).filter((r) => !r.offline).map((r) => (
        <ActionRow key={r.key} icon={<Lamp on={r.now.playing} />} onClick={() => { onClose(); onPlayIn(r.uid, item); }}
          right={r.mine && <span className="text-meta font-normal text-fg-2">dein Raum</span>}>{r.name}</ActionRow>
      ))}
    </Sheet>
  );
}
