import type { DocsLanguage } from '@/lib/docs-hub-translations';

type GuideCopy = {
  tasks: [string, string, string, string];
  kinds: [string, string, string];
  first: string;
  example: string;
  build: string;
  references: [string, string, string];
};

export const guideCopy: Record<DocsLanguage, GuideCopy> = {
  en: {
    tasks: ['Use Weaver', 'Install Lattice OS', 'Build a connector', 'Run it yourself'],
    kinds: ['Setup guide', 'Design proposal', 'Test report'],
    first: 'Open Weaver and start a conversation. Give it a note, the result you want and one detail it should double-check.',
    example: '“We’re meeting Friday at 9 in the courtyard. The library might be free if it rains. Draft a reminder and flag what I still need to confirm.”',
    build: 'Start with the permissions your connector needs. Trace one Slack request, then decide how to test when your connector should stay quiet.',
    references: ['Participation by invitation', 'Slack event handling', 'Desktop credentials and profiles'],
  },
  es: {
    tasks: ['Usar Weaver', 'Instalar Lattice OS', 'Crear un conector', 'Alojarlo tú mismo'],
    kinds: ['Guía de instalación', 'Propuesta de diseño', 'Informe de pruebas'],
    first: 'Abre Weaver e inicia una conversación. Dale una nota, el resultado que buscas y un detalle que deba verificar.',
    example: '«Nos vemos el viernes a las 9 en el patio. Puede que la biblioteca esté libre si llueve. Redacta un recordatorio e indica qué falta por confirmar.»',
    build: 'Define los permisos del conector. Sigue una solicitud de Slack y decide cómo probar cuándo debe guardar silencio.',
    references: ['Participación por invitación', 'Eventos de Slack', 'Credenciales y perfiles de escritorio'],
  },
  fr: {
    tasks: ['Utiliser Weaver', 'Installer Lattice OS', 'Créer un connecteur', 'Héberger soi-même'],
    kinds: ['Guide d’installation', 'Proposition de conception', 'Rapport de tests'],
    first: 'Ouvrez Weaver et lancez une conversation. Donnez-lui une note, le résultat souhaité et un détail à vérifier.',
    example: '« Rendez-vous vendredi à 9 h dans la cour. La bibliothèque sera peut-être libre en cas de pluie. Rédige un rappel et indique ce qui reste à confirmer. »',
    build: 'Définissez les autorisations du connecteur. Suivez une requête Slack et vérifiez dans quels cas le connecteur doit garder le silence.',
    references: ['Participation sur invitation', 'Événements Slack', 'Identifiants et profils de bureau'],
  },
  de: {
    tasks: ['Weaver nutzen', 'Lattice OS installieren', 'Konnektor entwickeln', 'Selbst hosten'],
    kinds: ['Einrichtung', 'Entwurf', 'Testbericht'],
    first: 'Öffne Weaver und beginne einen Chat. Gib eine Notiz, das gewünschte Ergebnis und ein zu prüfendes Detail an.',
    example: '„Wir treffen uns Freitag um 9 im Hof. Bei Regen ist die Bibliothek vielleicht frei. Schreib eine Erinnerung und markiere, was noch zu klären ist.“',
    build: 'Lege die Berechtigungen fest. Verfolge eine Slack-Anfrage und prüfe, wann der Konnektor schweigen sollte.',
    references: ['Teilnahme auf Einladung', 'Slack-Ereignisse', 'Anmeldedaten und Desktopprofile'],
  },
  th: {
    tasks: ['ใช้ Weaver', 'ติดตั้ง Lattice OS', 'สร้างตัวเชื่อมต่อ', 'โฮสต์ด้วยตนเอง'],
    kinds: ['คู่มือการติดตั้ง', 'ข้อเสนอการออกแบบ', 'รายงานการทดสอบ'],
    first: 'เปิด Weaver แล้วเริ่มสนทนา ส่งบันทึกพร้อมระบุผลลัพธ์ที่ต้องการและรายละเอียดที่ควรตรวจสอบ',
    example: '“เรานัดกันวันศุกร์ตอนเก้าโมงที่ลาน ถ้าฝนตกห้องสมุดอาจจะว่าง ช่วยร่างข้อความเตือนและระบุสิ่งที่ยังต้องยืนยัน”',
    build: 'กำหนดสิทธิ์ที่จำเป็น ติดตามคำขอจาก Slack แล้วทดสอบว่าเมื่อใดตัวเชื่อมต่อควรงดตอบ',
    references: ['การเข้าร่วมเมื่อได้รับเชิญ', 'เหตุการณ์ใน Slack', 'ข้อมูลรับรองและโปรไฟล์เดสก์ท็อป'],
  },
  vi: {
    tasks: ['Dùng Weaver', 'Cài đặt Lattice OS', 'Tạo trình kết nối', 'Tự lưu trữ'],
    kinds: ['Hướng dẫn cài đặt', 'Đề xuất thiết kế', 'Báo cáo thử nghiệm'],
    first: 'Mở Weaver và bắt đầu cuộc trò chuyện. Gửi ghi chú, kết quả bạn muốn và một chi tiết cần kiểm tra.',
    example: '“Chúng ta hẹn nhau lúc 9 giờ thứ Sáu ở sân. Nếu trời mưa, thư viện có thể còn chỗ. Hãy soạn lời nhắc và ghi rõ điều cần xác nhận.”',
    build: 'Xác định các quyền cần thiết. Theo dõi một yêu cầu Slack rồi kiểm tra khi nào trình kết nối nên im lặng.',
    references: ['Tham gia khi được mời', 'Sự kiện Slack', 'Thông tin xác thực và hồ sơ máy tính'],
  },
};
