import { useEffect, useState } from 'react';
import { MapContainer, ImageOverlay, Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import { supabase } from './lib/supabaseClient';
import { MapPin, Navigation, Fish, Clock, ThumbsUp, ThumbsDown, X, MessageSquare, User, LogOut, LogIn, Home, BookOpen, Image as ImageIcon } from 'lucide-react';
import L from 'leaflet';
import './index.css';

// Tauri 环境检测（Web 预览时不调用 Tauri API）
const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;


// 自定义 Marker 图标 (因为我们在使用暗黑风格)
const createCustomIcon = (type) => {
  const color = type === 'hotspot' ? '#ff3366' : '#00e5ff';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${color}" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-map-pin"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 15 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>`;

  return L.divIcon({
    className: 'custom-marker',
    html: svg,
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32]
  });
};

// 时间格式化辅助函数
const formatTimeAgo = (timestamp) => {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}天前`;
  if (hours > 0) return `${hours}小时前`;
  if (minutes > 0) return `${minutes}分钟前`;
  return '刚刚';
};

// ==========================================
// 地图真实坐标映射系统 (Coordinate Mapping System)
// ==========================================
// 由于我们使用的是本地截取的静态大图 (CRS.Simple)，图的尺寸是像素 (0~宽, -高~0)
// 而游戏内的真实坐标是 (x, y)，x 向右递增，y 向下递增。
// 为实现真实映射，我们需要对每张图片进行校准（Calibration）：给出图片左上角和右下角分别在游戏里对应的真实坐标。

const MAP_CONFIG = {
  // 当前我们测试用的 00.png 默认作为"老奥斯陆格湖"的底图。
  '老奥斯陆格湖': {
    pixelSize: [1200, 1300],         // UI加载的底图界限 [宽, 高] -> bounds [[0, 0], [1300, 1200]]  (lat: 0~1300, lng: 0~1200)
    topLeftGameXY: [2, 81],           // 图片左上角对应的游戏坐标 (X, Y)
    bottomRightGameXY: [76, 0]        // 图片右下角对应的游戏坐标 (X, Y)
  },
  // 如果缺少配置，将 fallback 给一个通用的映射
  'DEFAULT': {
    pixelSize: [1200, 1300],
    topLeftGameXY: [2, 81],
    bottomRightGameXY: [76, 0]
  }
};

/**
 * 【正向映射】游戏真实坐标 (x,y) -> Leaflet 像素坐标 [lat, lng]
 * 用于：渲染 Marker 图标位置
 */
const gameToLeafletPos = (gameX, gameY, mapName) => {
  const config = MAP_CONFIG[mapName] || MAP_CONFIG['DEFAULT'];
  const { pixelSize, topLeftGameXY, bottomRightGameXY } = config;

  // 计算 X 轴从左到右的比例
  const percentX = (gameX - topLeftGameXY[0]) / (bottomRightGameXY[0] - topLeftGameXY[0]);
  // 计算 Y 轴从下到上的比例（因为 Leaflet 中 lat 越高越靠上，游戏里也是 Y 越大越靠上（由 0 变 81））
  const percentY = (gameY - bottomRightGameXY[1]) / (topLeftGameXY[1] - bottomRightGameXY[1]);

  // 映射到像素体系 (Leaflet bounds: [[0,0], [高, 宽]])
  const pxLng = percentX * pixelSize[0]; // 横断Lng
  const pxLat = percentY * pixelSize[1]; // 纵段Lat

  return [pxLat, pxLng];
};

/**
 * 【反向映射】Leaflet 像素坐标 [lat, lng] -> 游戏真实坐标 (x,y)
 * 用于：鼠标点击地图获取现实坐标
 */
const leafletToGamePos = (lat, lng, mapName) => {
  const config = MAP_CONFIG[mapName] || MAP_CONFIG['DEFAULT'];
  const { pixelSize, topLeftGameXY, bottomRightGameXY } = config;

  // 根据 Lng 倒推出 X 的水平位置比例
  const percentX = lng / pixelSize[0];
  // 根据 Lat (正值，从底向上) 推导出 Y 占据总高度的比例
  const percentY = lat / pixelSize[1];

  // 还原真实坐标并取整
  const gameX = Math.round(topLeftGameXY[0] + percentX * (bottomRightGameXY[0] - topLeftGameXY[0]));
  const gameY = Math.round(bottomRightGameXY[1] + percentY * (topLeftGameXY[1] - bottomRightGameXY[1]));

  return [gameX, gameY];
};


// 初始钓点数据 (使用真实的 timestamp 用于测试排序和时效性)
// 重大变更：不再存 pos 像素，而是直接存真实的 gameX, gameY
const now = Date.now();
const initialSpots = [];

// ======= Guide Mock Data =======
const initialGuides = [
  {
    id: 1,
    title: '【新手教程】从零开始的俄钓4赚钱生存指南',
    author: '官方搬运工',
    category: '新手教程',
    content: '欢迎来到俄罗斯钓鱼4的世界！前期的主要目标是攒钱买齐基本的三大件（手竿、海竿、路亚）。\n\n1. 就在新手村（科马罗夫湖）用送的手竿钓鲫鱼。\n2. 攒到第一笔启动资金后，建议先买一套便宜的路亚钓组去唯有河刷白眼鱼。\n3. 注意保留游戏内送的各种免费饵料。\n\n不要着急，慢慢体验游戏风景！',
    image: null,
    timestamp: Date.now() - 86400000 * 3, // 3 days ago
    views: 1205,
    likes: 342,
    comments: ['太有用了，感谢大佬！', '我当初就是这么起步的...']
  }
];

// 核心：点击地图获取坐标辅助组件
// 核心：点击/移动地图获取坐标辅助组件
const MapEventGrabber = ({ onMapClick, onMapMouseMove }) => {
  useMapEvents({
    click(e) {
      if (onMapClick) onMapClick(e.latlng.lat, e.latlng.lng);
    },
    mousemove(e) {
      if (onMapMouseMove) onMapMouseMove(e.latlng.lat, e.latlng.lng);
    }
  });
  return null;
};

// 地图视野控制组件
const MapController = ({ bounds }) => {
  const map = useMap();
  useEffect(() => {
    map.fitBounds(bounds);
    map.setMaxBounds(bounds);
  }, [map, bounds]);
  return null;
};

// 地图缩放控制组件
const MapZoomControl = () => {
  const map = useMap();
  return (
    <div className="leaflet-bottom leaflet-right" style={{ marginBottom: '20px', marginRight: '20px', zIndex: 1000 }}>
      {/* 确保 z-index 高于地图其他元素，并且不阻止自身点击事件冒泡到自己内部 */}
      <div
        className="leaflet-control-zoom leaflet-bar leaflet-control"
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <a
          className="leaflet-control-zoom-in"
          href="#"
          title="Zoom in"
          role="button"
          aria-label="Zoom in"
          onClick={(e) => { e.preventDefault(); map.zoomIn(); }}
          style={{ cursor: 'pointer' }}
        >
          +
        </a>
        <a
          className="leaflet-control-zoom-out"
          href="#"
          title="Zoom out"
          role="button"
          aria-label="Zoom out"
          onClick={(e) => { e.preventDefault(); map.zoomOut(); }}
          style={{ cursor: 'pointer' }}
        >
          −
        </a>
      </div>
    </div>
  );
};

const AuthPage = ({ onLoginSuccess }) => {
  const [isRegister, setIsRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    if (isRegister) {
      // 检查是否已被注册
      const { data: existingUser, error: checkError } = await supabase
        .from('users')
        .select('username')
        .eq('username', username)
        .single();

      if (existingUser) {
        setError('该用户名已被注册！');
        setLoading(false);
        return;
      }

      // 实行注册 (明文密码仅供测试)
      const { error: insertError } = await supabase
        .from('users')
        .insert([{ username, password }]);

      if (insertError) {
        setError('注册失败: ' + insertError.message);
      } else {
        onLoginSuccess(username);
      }
    } else {
      // 登录查询
      const { data: user, error: loginError } = await supabase
        .from('users')
        .select('*')
        .eq('username', username)
        .eq('password', password)
        .single();

      if (user) {
        onLoginSuccess(username);
      } else {
        setError('用户名或密码错误！');
      }
    }
    setLoading(false);
  };

  return (
    <div style={{
      width: '100vw',
      height: '100vh',
      backgroundImage: 'url("/上鱼.png")',
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative'
    }}>
      {/* 沉浸式暗化遮罩层 */}
      <div style={{
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        background: 'linear-gradient(135deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.15) 100%)',
        zIndex: 0
      }}></div>

      <div style={{
        zIndex: 1,
        display: 'flex',
        width: '900px',
        maxWidth: '95vw',
        height: '520px',
        background: 'rgba(10, 14, 18, 0.18)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        borderRadius: '24px',
        boxShadow: '0 32px 64px rgba(0,0,0,0.5)',
        border: '1px solid rgba(255, 255, 255, 0.1)',
        overflow: 'hidden'
      }}>
        {/* 左侧品牌展示区 */}
        <div style={{
          flex: 1,
          padding: '48px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: 'linear-gradient(to right, rgba(0, 0, 0, 0.6), transparent)',
          color: '#fff'
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
              <h1 style={{ fontSize: '2.8rem', fontWeight: 900, margin: 0, color: '#fff', letterSpacing: '4px' }}>
                俄钓<span style={{ color: '#00e5ff' }}>社区</span>
              </h1>
            </div>
            <p style={{ fontSize: '1.2rem', color: 'rgba(255,255,255,0.8)', lineHeight: 1.6, fontWeight: 300 }}>
              探索每一个隐秘钓点，<br />与顶级钓手分享渔获时刻。
            </p>
          </div>

          <div style={{ fontSize: '0.9rem', color: 'rgba(255,255,255,0.4)' }}>
            © {new Date().getFullYear()} RF4 Community. All rights reserved.
          </div>
        </div>

        {/* 右侧表单区 */}
        <div style={{
          width: '400px',
          background: 'rgba(10, 15, 20, 0.45)',
          padding: '48px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          borderLeft: '1px solid rgba(255,255,255,0.05)'
        }}>
          <h2 style={{ fontSize: '1.8rem', fontWeight: 600, color: '#fff', margin: '0 0 8px 0' }}>
            {isRegister ? '加入社区' : '欢迎回来'}
          </h2>
          <p style={{ color: 'rgba(255,255,255,0.5)', marginBottom: '32px', fontSize: '0.95rem' }}>
            {isRegister ? '带上你的钓具，开启新的征程' : '登录你的账户以继续探索'}
          </p>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div>
              <input
                className="login-input-focus"
                style={{
                  width: '100%', padding: '14px 16px', borderRadius: '12px',
                  background: 'rgba(255, 255, 255, 0.05)', border: '1px solid rgba(255,255,255,0.1)',
                  color: '#fff', fontSize: '1rem', outline: 'none', transition: 'all 0.3s',
                  boxSizing: 'border-box'
                }}
                placeholder="用户名" value={username} onChange={e => setUsername(e.target.value)} required
              />
            </div>
            <div>
              <input
                type="password"
                className="login-input-focus"
                style={{
                  width: '100%', padding: '14px 16px', borderRadius: '12px',
                  background: 'rgba(255, 255, 255, 0.05)', border: '1px solid rgba(255,255,255,0.1)',
                  color: '#fff', fontSize: '1rem', outline: 'none', transition: 'all 0.3s',
                  boxSizing: 'border-box'
                }}
                placeholder="密码" value={password} onChange={e => setPassword(e.target.value)} required
              />
            </div>

            {error && <div style={{ color: '#ff3366', fontSize: '0.9rem', padding: '10px', background: 'rgba(255, 51, 102, 0.1)', borderRadius: '8px', border: '1px solid rgba(255, 51, 102, 0.2)' }}>{error}</div>}

            <button type="submit" disabled={loading} style={{
              marginTop: '12px', padding: '14px', borderRadius: '12px',
              background: 'linear-gradient(90deg, #00e5ff, #0099ff)',
              color: '#000', fontSize: '1.1rem', fontWeight: 700,
              cursor: 'pointer', border: 'none', transition: 'all 0.3s',
              opacity: loading ? 0.7 : 1, boxShadow: '0 8px 16px rgba(0, 229, 255, 0.2)'
            }}>
              {loading ? '验证中...' : (isRegister ? '进入钓场' : '登录社区')}
            </button>
          </form>

          <div style={{ marginTop: '32px', textAlign: 'center' }}>
            <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: '0.95rem' }}>
              {isRegister ? '已有存档？' : '新渔夫报到？'}
            </span>
            <span
              style={{ color: '#00e5ff', fontSize: '0.95rem', fontWeight: 600, cursor: 'pointer', marginLeft: '8px', transition: '0.2s' }}
              onClick={() => { setIsRegister(!isRegister); setError(''); }}
            >
              {isRegister ? '返回登录' : '点此注册'}
            </span>
          </div>
        </div>
      </div>

      {/* 行内样式注入点（为了 hover 那些不需要在外面加 css 的地方） */}
      <style>{`
        .login-input-focus:focus {
          border-color: #00e5ff !important;
          background: rgba(0, 229, 255, 0.05) !important;
          box-shadow: 0 0 0 4px rgba(0, 229, 255, 0.1);
        }
        button[type="submit"]:hover {
          transform: translateY(-2px);
          box-shadow: 0 12px 20px rgba(0, 229, 255, 0.3) !important;
        }
      `}</style>
    </div>
  );
};

// 新增点位表单弹窗组件
const AddSpotModal = ({ isOpen, onClose, onAdd, initialCoords = null, initialMap = '老奥斯陆格湖', currentUser }) => {
  const [formData, setFormData] = useState({
    name: '', map: initialMap, fish: '', bait: '', desc: '', tags: [], image: null,
    bite_time: '白天', gear: '浮子钓具', rig: '固定', power: '60%', depth: '100cm'
  });

  const AVAILABLE_TAGS = ['搬砖', '蹲星', '金币饵', '饵鱼', '刷浮子', '刷水底', '单饵', '蓝冠'];
  const MAPS = ['别墅池塘', '克马羚诺也湖', '埃尔克湖', '唯有诺克河', '旧奥斯特罗格湖', '白河', '廓里湖', '梅德韦杰湖', '沃尔霍夫河', '北顿涅茨河', '苏拉河', '拉多加湖', '琥珀湖', '拉多加湖群岛', '阿赫图巴河', '铜湖', '下通古斯卡河', '亚马河', '挪威海'];

  // 当弹窗打开或收到新的初始坐标时，更新表单
  useEffect(() => {
    if (isOpen) {
      setFormData(prev => ({
        ...prev,
        map: initialMap,
        name: initialCoords ? `${Math.round(initialCoords.x)} : ${Math.round(initialCoords.y)}` : prev.name
      }));
    }
  }, [isOpen, initialCoords, initialMap]);

  if (!isOpen) return null;

  const toggleTag = (tag) => {
    setFormData(prev => ({
      ...prev,
      tags: prev.tags.includes(tag) ? prev.tags.filter(t => t !== tag) : [...prev.tags, tag]
    }));
  };

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData(prev => ({ ...prev, image: reader.result }));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.name || !formData.fish || !formData.bait) return;

    // 智能提取用户在输入框中填写的坐标数据 (支持各种分隔符，甚至纯文本中夹带坐标)
    const matches = formData.name.match(/\d+/g);
    const parsedX = matches && matches[0] ? parseFloat(matches[0]) : 0;
    const parsedY = matches && matches[1] ? parseFloat(matches[1]) : 0;

    // 插入数据库
    const insertToDB = async () => {
      const { data, error } = await supabase.from('spots').insert({
        game_x: parsedX,
        game_y: parsedY,
        name: formData.name,
        map: formData.map,
        fish: formData.fish,
        bait: formData.bait,
        description: formData.desc,
        tags: formData.tags,
        image_url: formData.image, // 暂用 Base64, 生产环境应走 Storage
        bite_time: formData.bite_time,
        gear: formData.gear,
        rig: formData.rig,
        power: formData.power,
        depth: formData.depth,
        timestamp: Date.now(),
        type: 'normal',
        author: currentUser // 这里假设组件传了 currentUser 下来
      }).select();

      if (!error && data) {
        onAdd({ ...data[0], comments: [] });
      }
    };

    insertToDB();

    setFormData({
      name: '', map: initialMap, fish: '', bait: '', desc: '', tags: [], image: null,
      bite_time: '白天', gear: '浮子钓具', rig: '固定', power: '60%', depth: '100cm'
    });
    onClose();
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      background: 'rgba(0,0,0,0.7)', zIndex: 2000,
      display: 'flex', alignItems: 'center', justifyContent: 'center'
    }}>
      <div className="glass-panel" style={{ width: '480px', padding: '24px', borderRadius: '16px', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '20px' }}>
          <h2 style={{ fontSize: '1.2rem', margin: 0 }}>🎣 发布新点位 / 攻略</h2>
          <X style={{ cursor: 'pointer' }} onClick={onClose} />
        </div>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

          <div style={{ display: 'flex', gap: '8px' }}>
            <select className="input-glass" style={{ flex: 1, backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              value={formData.map} onChange={e => setFormData({ ...formData, map: e.target.value })}>
              {MAPS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <input className="input-glass" placeholder="点位坐标或任意名称 (如: 47:20)" style={{ flex: 1 }}
              value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <input className="input-glass" placeholder="目标鱼种 (如: 雅罗鱼)" style={{ flex: 1 }}
              value={formData.fish} onChange={e => setFormData({ ...formData, fish: e.target.value })} required />
            <input className="input-glass" placeholder="推荐饵料 (如: 树皮+蜉蝣)" style={{ flex: 1 }}
              value={formData.bait} onChange={e => setFormData({ ...formData, bait: e.target.value })} required />
            <select className="input-glass" style={{ flex: 1, backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              value={formData.bite_time} onChange={e => setFormData({ ...formData, bite_time: e.target.value })}>
              {['白天', '黑夜', '全天', '清晨/黄昏'].map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>

          <div style={{ display: 'flex', gap: '8px', background: 'rgba(0,0,0,0.2)', padding: '12px', borderRadius: '8px', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 45%', display: 'flex', gap: '8px', alignItems: 'center' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', width: '40px' }}>渔具</span>
              <select className="input-glass" style={{ flex: 1, padding: '6px', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                value={formData.gear} onChange={e => setFormData({ ...formData, gear: e.target.value })}>
                {['浮子钓具', '底钓竿', '绞肉机(路亚)', '枪柄(绞线)', '手竿'].map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div style={{ flex: '1 1 45%', display: 'flex', gap: '8px', alignItems: 'center' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', width: '40px' }}>钓组</span>
              <select className="input-glass" style={{ flex: 1, padding: '6px', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                value={formData.rig} onChange={e => setFormData({ ...formData, rig: e.target.value })}>
                {['固定', '滑漂', '经典毛发', '雪人', '德州', '卡罗莱纳', '直通', '环形'].map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div style={{ flex: '1 1 45%', display: 'flex', gap: '8px', alignItems: 'center' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', width: '40px' }}>力度</span>
              <input className="input-glass" placeholder="如: 60%" style={{ flex: 1, padding: '6px' }}
                value={formData.power} onChange={e => setFormData({ ...formData, power: e.target.value })} />
            </div>
            <div style={{ flex: '1 1 45%', display: 'flex', gap: '8px', alignItems: 'center' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', width: '40px' }}>深度</span>
              <input className="input-glass" placeholder="如: 100cm" style={{ flex: 1, padding: '6px' }}
                value={formData.depth} onChange={e => setFormData({ ...formData, depth: e.target.value })} />
            </div>
          </div>

          <textarea className="input-glass" placeholder="说点什么... (可记叙挂底与线组详细搭配)" rows={2} style={{ resize: 'vertical' }}
            value={formData.desc} onChange={e => setFormData({ ...formData, desc: e.target.value })} />

          {/* 图片上传区域 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <label style={{
              display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer',
              background: 'rgba(0, 229, 255, 0.1)', color: 'var(--brand-primary)', border: '1px dashed var(--brand-primary)',
              padding: '8px 16px', borderRadius: '8px', fontSize: '0.9rem', fontWeight: 600, transition: 'all 0.2s'
            }}>
              <input type="file" accept="image/*" onChange={handleImageUpload} style={{ display: 'none' }} />
              <span>+ 上传渔获截图</span>
            </label>
            {formData.image && (
              <div style={{ position: 'relative', width: '60px', height: '40px', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--border-glass)' }}>
                <img src={formData.image} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                <div style={{ position: 'absolute', top: 0, right: 0, background: 'rgba(0,0,0,0.5)', width: '16px', height: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#fff' }} onClick={() => setFormData({ ...formData, image: null })}>
                  <X size={12} />
                </div>
              </div>
            )}
          </div>

          <div>
            <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>适合玩法 (多选):</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {AVAILABLE_TAGS.map(tag => (
                <div
                  key={tag}
                  onClick={() => toggleTag(tag)}
                  style={{
                    padding: '4px 12px', borderRadius: '16px', fontSize: '0.85rem', cursor: 'pointer',
                    background: formData.tags.includes(tag) ? 'var(--brand-primary)' : 'rgba(0,0,0,0.05)',
                    color: formData.tags.includes(tag) ? '#000' : 'var(--text-secondary)',
                    transition: 'all 0.2s', border: '1px solid',
                    borderColor: formData.tags.includes(tag) ? 'transparent' : 'rgba(0,0,0,0.1)'
                  }}
                >
                  {tag}
                </div>
              ))}
            </div>
          </div>

          <button type="submit" className="btn btn-primary" style={{ marginTop: '10px', padding: '12px' }}>
            发布到社区
          </button>
        </form>
      </div>
    </div>
  );
};

// 地图标点与动态列表独立组件 (原社区核心)
function MapSpotView({ spots, setSpots, currentUser, isModalOpen, setIsModalOpen, expandedComments, setExpandedComments, sortBy, setSortBy, handleAddComment, handleVote, isStale, bounds, mapImageUrl }) {
  const [filterMap, setFilterMap] = useState('全部地图');
  const [filterFish, setFilterFish] = useState('全部鱼种');
  const [filterTag, setFilterTag] = useState('全部');
  const [initialCoords, setInitialCoords] = useState(null);
  const [hoverCoords, setHoverCoords] = useState(null);
  const [selectedSpotModal, setSelectedSpotModal] = useState(null); // 跟踪鼠标悬停的实时游戏坐标

  const MAPS = ['全部地图', '别墅池塘', '克马羚诺也湖', '埃尔克湖', '唯有诺克河', '旧奥斯特罗格湖', '白河', '廓里湖', '梅德韦杰湖', '沃尔霍夫河', '北顿涅茨河', '苏拉河', '拉多加湖', '琥珀湖', '拉多加湖群岛', '阿赫图巴河', '铜湖', '下通古斯卡河', '亚马河', '挪威海'];

  // 用户点击地图图片时触发坐标转换并唤起发布弹窗
  const handleMapClick = (lat, lng) => {
    // 根据当前选中的地图上下文换算为游戏坐标，如果是“全部地图”则回退到缺省配置
    const currentContextMap = filterMap !== '全部地图' ? filterMap : '旧奥斯特罗格湖';
    const [gameX, gameY] = leafletToGamePos(lat, lng, currentContextMap);

    // 注入提取到的真实坐标供弹窗使用
    setInitialCoords({ x: gameX, y: gameY });
    setIsModalOpen(true);
  };

  // 鼠标在地图上移动时实时推算坐标
  const handleMapMouseMove = (lat, lng) => {
    const currentContextMap = filterMap !== '全部地图' ? filterMap : '旧奥斯特罗格湖';
    const [gameX, gameY] = leafletToGamePos(lat, lng, currentContextMap);
    setHoverCoords({ x: gameX, y: gameY });
  };

  // 提取动态鱼种列表
  const uniqueFishes = ['全部鱼种', ...new Set(spots.map(s => s.fish).filter(Boolean))];
  const FAST_TAGS = ['全部', '搬砖', '蹲星', '金币饵', '饵鱼', '刷浮子', '刷水底', '单饵', '蓝冠'];

  // 切换评论展开状态
  const toggleComments = (id) => {
    setExpandedComments(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  // 综合筛选
  const filteredSpots = spots.filter(spot => {
    if (filterMap !== '全部地图' && spot.map !== filterMap) return false;
    if (filterFish !== '全部鱼种' && spot.fish !== (filterFish === '全部鱼种' ? spot.fish : filterFish)) { // Fix logic if spot.fish has multiple separated by space
      if (filterFish !== '全部鱼种' && !spot.fish.includes(filterFish)) return false;
    }
    if (filterTag !== '全部' && (!spot.tags || !spot.tags.includes(filterTag))) return false;
    return true;
  });

  // 衍生状态：计算排序后的数据列表且提取出每个点的失效状态
  const sortedSpots = [...filteredSpots].sort((a, b) => {
    if (sortBy === 'hot') {
      const scoreA = a.likes - a.dislikes;
      const scoreB = b.likes - b.dislikes;
      if (scoreA !== scoreB) return scoreB - scoreA;
      return b.timestamp - a.timestamp;
    }
    return b.timestamp - a.timestamp;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: 'var(--bg-dark)' }}>

      <style>{`
        .hide-scrollbar::-webkit-scrollbar { display: none; }
        .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
        .card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 20px; align-content: start; }
      `}</style>

      {/* 1. 全局顶部操作与筛选导航 (Global Top Action Bar) */}
      <div style={{
        display: 'flex', flexDirection: 'column', gap: '16px', padding: '20px 32px',
        background: 'var(--bg-card)', borderBottom: '1px solid var(--border-glass)', zIndex: 100
      }}>
        {/* 上半部：核心标题与投稿发布 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: '24px', alignItems: 'center' }}>
            <button className="btn btn-primary" style={{ padding: '8px 24px', fontSize: '1.05rem', fontWeight: 600, borderRadius: '8px' }} onClick={() => setIsModalOpen(true)}>
              📝 发布我的点位
            </button>
            <div style={{ fontSize: '1.25rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              社区图鉴库 <span style={{ fontSize: '0.9rem', color: 'var(--brand-primary)', marginLeft: '8px' }}>({filteredSpots.length} 个点位)</span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', background: 'rgba(0,0,0,0.05)', padding: '4px', borderRadius: '12px', border: '1px solid var(--border-glass)' }}>
            <div
              style={{
                padding: '6px 16px', cursor: 'pointer', borderRadius: '8px', fontSize: '0.95rem', fontWeight: sortBy === 'new' ? 600 : 400,
                background: sortBy === 'new' ? '#fff' : 'transparent', color: sortBy === 'new' ? '#ff8c00' : 'var(--text-secondary)',
                boxShadow: sortBy === 'new' ? '0 2px 8px rgba(0,0,0,0.1)' : 'none', transition: '0.2s'
              }}
              onClick={() => setSortBy('new')}
            >
              最新发布
            </div>
            <div
              style={{
                padding: '6px 16px', cursor: 'pointer', borderRadius: '8px', fontSize: '0.95rem', fontWeight: sortBy === 'hot' ? 600 : 400,
                background: sortBy === 'hot' ? '#fff' : 'transparent', color: sortBy === 'hot' ? '#ff8c00' : 'var(--text-secondary)',
                boxShadow: sortBy === 'hot' ? '0 2px 8px rgba(0,0,0,0.1)' : 'none', transition: '0.2s'
              }}
              onClick={() => setSortBy('hot')}
            >
              🔥 热门排行
            </div>
          </div>
        </div>

        {/* 下半部：水平横向筛选带 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '24px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', fontWeight: 600 }}>目标地图:</span>
            <select className="input-glass" style={{ minWidth: '160px', padding: '6px 12px', fontSize: '0.95rem', border: '1px solid var(--border-glass)', background: 'rgba(255,255,255,0.5)', outline: 'none', color: 'var(--text-primary)', borderRadius: '8px' }}
              value={filterMap} onChange={e => setFilterMap(e.target.value)}>
              {MAPS.map(m => <option key={m} value={m} style={{ background: '#fff', color: '#000' }}>{m}</option>)}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', fontWeight: 600 }}>锁定鱼种:</span>
            <select className="input-glass" style={{ minWidth: '160px', padding: '6px 12px', fontSize: '0.95rem', border: '1px solid var(--border-glass)', background: 'rgba(255,255,255,0.5)', outline: 'none', color: 'var(--text-primary)', borderRadius: '8px' }}
              value={filterFish} onChange={e => setFilterFish(e.target.value)}>
              {uniqueFishes.map(f => <option key={f} value={f} style={{ background: '#fff', color: '#000' }}>{f}</option>)}
            </select>
          </div>

          <div style={{ width: '1px', height: '24px', background: 'var(--border-glass)' }}></div>

          <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', WebkitOverflowScrolling: 'touch', flex: 1 }} className="hide-scrollbar">
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', fontWeight: 600, alignSelf: 'center', marginRight: '4px', whiteSpace: 'nowrap' }}>主题分类:</span>
            {FAST_TAGS.map(tag => (
              <div
                key={tag}
                onClick={() => setFilterTag(tag)}
                style={{
                  padding: '6px 16px', borderRadius: '20px', fontSize: '0.9rem', whiteSpace: 'nowrap', cursor: 'pointer',
                  background: filterTag === tag ? '#ff8c00' : 'rgba(0,0,0,0.03)',
                  border: filterTag === tag ? '1px solid #ff8c00' : '1px solid var(--border-glass)',
                  color: filterTag === tag ? '#fff' : 'var(--text-secondary)',
                  fontWeight: filterTag === tag ? 600 : 500,
                  transition: 'all 0.2s'
                }}
              >
                {tag}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 2. 宽屏双列内容区 (Split View) */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>

        {/* 左侧：真正的多列网格卡片画廊 (Grid Layout) */}
        <div style={{ flex: 1, padding: '32px', overflowY: 'auto' }} className="hide-scrollbar">
          {sortedSpots.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '100px 0', color: 'var(--text-muted)' }}>没有符合该条件的点位记录。亲自去探一条新路线吧！</div>
          ) : (
            <div className="card-grid">
              {sortedSpots.map(spot => {
                const stale = isStale(spot.timestamp);
                return (
                  <div key={spot.id} style={{
                    background: 'var(--bg-card)', borderRadius: '16px', padding: '20px',
                    boxShadow: 'var(--shadow-lg)', opacity: stale ? 0.7 : 1, filter: stale ? 'grayscale(0.3)' : 'none',
                    border: spot.type === 'hotspot' ? '1px solid rgba(255, 140, 0, 0.4)' : '1px solid var(--border-glass)',
                    display: 'flex', flexDirection: 'column', cursor: 'pointer', transition: 'all 0.2s'
                  }} className="spot-card-hover" onClick={() => setSelectedSpotModal(spot)}>
                    <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '16px', lineHeight: '1.4' }}>
                      {spot.description || spot.desc || `${spot.map || '神秘水域'} 高产区域探秘记录`}
                      {spot.likes >= 5 && <span style={{ marginLeft: '6px' }} title="热门点位">🔥</span>}
                      {stale && <span style={{ marginLeft: '6px', fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 'normal', border: '1px solid', padding: '2px 6px', borderRadius: '4px' }}>可能已刷新</span>}
                    </div>

                    <div style={{ display: 'flex', gap: '16px', flex: 1 }}>
                      {/* 属性胶囊流 */}
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', width: '32px' }}>水域</span>
                          <span style={{ background: 'rgba(255, 140, 0, 0.1)', color: '#ff8c00', border: '1px solid rgba(255, 140, 0, 0.2)', padding: '2px 10px', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600 }}>{spot.map || '未知'}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', width: '32px' }}>坐标</span>
                          <span style={{ background: 'rgba(255, 140, 0, 0.1)', color: '#ff8c00', border: '1px solid rgba(255, 140, 0, 0.2)', padding: '2px 10px', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600 }}>{spot.name || '未知'}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', width: '32px' }}>鱼种</span>
                          <span style={{ background: 'rgba(255, 140, 0, 0.1)', color: '#ff8c00', border: '1px solid rgba(255, 140, 0, 0.2)', padding: '2px 10px', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600 }}>{spot.fish || '杂鱼'}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                          <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', width: '32px', marginTop: '3px' }}>玩法</span>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {(spot.tags && spot.tags.length > 0 ? spot.tags : ['探索']).map(tag => (
                              <span key={tag} style={{ background: 'rgba(0, 229, 255, 0.1)', color: 'var(--brand-primary)', border: '1px solid rgba(0, 229, 255, 0.2)', padding: '2px 10px', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600 }}>{tag}</span>
                            ))}
                          </div>
                        </div>

                        {/* 扩展专业参数区 */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', background: 'rgba(255,255,255,0.02)', padding: '10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                          {spot.bite_time && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', width: '28px' }}>鱼口</span>
                              <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '1px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600 }}>{spot.bite_time}</span>
                            </div>
                          )}
                          {spot.gear && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', width: '28px' }}>渔具</span>
                              <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '1px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600 }}>{spot.gear}</span>
                            </div>
                          )}
                          {spot.rig && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', width: '28px' }}>钓组</span>
                              <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '1px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600 }}>{spot.rig}</span>
                            </div>
                          )}
                          {spot.power && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', width: '28px' }}>力度</span>
                              <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '1px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600 }}>{spot.power}</span>
                            </div>
                          )}
                          {spot.depth && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', width: '28px' }}>深度</span>
                              <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '1px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600 }}>{spot.depth}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 右边大配图区 (横屏卡片比例更协调) */}
                      <div style={{ width: '130px', height: '110px', borderRadius: '12px', overflow: 'hidden', background: 'rgba(0,0,0,0.03)', position: 'relative', border: '1px solid var(--border-glass)' }}>
                        {(spot.image_url || spot.image) ? (
                          <img src={spot.image_url || spot.image} alt="spot cover" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', flexWrap: 'wrap', gap: '2px', padding: '6px', opacity: 0.15 }}>
                            {Array(9).fill(0).map((_, i) => <div key={i} style={{ flex: '1 0 30%', background: 'var(--text-primary)', borderRadius: '3px' }}></div>)}
                          </div>
                        )}
                        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, background: 'linear-gradient(to top, rgba(0, 0, 0, 0.5), transparent)', display: 'flex', alignItems: 'flex-end', padding: '10px' }}>
                          <span style={{ color: '#fff', fontSize: '0.8rem', fontWeight: 600, textShadow: '0 1px 2px rgba(0,0,0,0.8)' }}>饵: {spot.bait}</span>
                        </div>
                      </div>
                    </div>

                    {/* 卡片底板：用户与数据摘要 */}
                    <div style={{ marginTop: '20px', paddingTop: '16px', borderTop: '1px dashed var(--border-glass)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: '32px', height: '32px', borderRadius: '16px', background: 'rgba(255, 140, 0, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <User size={16} color="#ff8c00" />
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ color: 'var(--text-primary)', fontSize: '0.95rem', fontWeight: 600 }}>{spot.author || '匿名探险家'}</span>
                              {spot.likes > 8 && <span style={{ background: '#ff3366', color: '#fff', fontSize: '0.65rem', padding: '2px 6px', borderRadius: '4px', fontWeight: 600 }}>大师</span>}
                            </div>
                            <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{formatTimeAgo(spot.timestamp)} 发布</span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-secondary)', fontSize: '0.9rem', fontWeight: 500 }}>
                        <div style={{ display: 'flex', gap: '20px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><span>👁</span> {spot.views ?? 0}</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', transition: '0.2s', color: spot.likes > 0 ? '#ff8c00' : 'inherit' }} onClick={(e) => { e.stopPropagation(); handleVote(spot.id, 'likes'); }}>
                            <ThumbsUp size={16} /> {spot.likes}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <MessageSquare size={16} /> {spot.comments?.length || 0}
                          </div>
                        </div>
                        <div style={{ cursor: 'pointer', color: 'var(--brand-primary)', fontWeight: 600, background: 'rgba(0, 229, 255, 0.1)', padding: '6px 12px', borderRadius: '20px', fontSize: '0.85rem' }}>
                          查看详情 {'>'}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 右侧：雷达悬挂小地图 (Map Radar Area) */}
        <div style={{ width: '450px', height: '100%', background: 'var(--bg-card)', borderLeft: '1px solid var(--border-glass)', position: 'relative', boxShadow: '-10px 0 20px rgba(0,0,0,0.02)' }}>
          {/* 小提示条 */}
          <div style={{ position: 'absolute', top: '16px', right: '16px', zIndex: 1000, background: 'rgba(255,255,255,0.9)', padding: '6px 12px', borderRadius: '20px', fontSize: '0.85rem', fontWeight: 600, color: '#ff8c00', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <MapPin size={14} /> 实时动态地图
          </div>

          <MapContainer
            crs={L.CRS.Simple}
            bounds={bounds}
            zoomControl={false}
            minZoom={-8}
            style={{ height: '100%', width: '100%', background: 'transparent', cursor: 'crosshair' }}
          >
            <MapEventGrabber onMapClick={handleMapClick} onMapMouseMove={handleMapMouseMove} />
            <MapController bounds={bounds} />
            <ImageOverlay
              url={mapImageUrl}
              bounds={bounds}
            />
            <MapZoomControl />
          </MapContainer>

          {/* 实时动态坐标显示屏 (跟随鼠标) */}
          {hoverCoords && (
            <div style={{
              position: 'absolute', bottom: '16px', left: '16px', zIndex: 1000,
              background: 'rgba(0,0,0,0.7)', padding: '6px 12px', borderRadius: '8px',
              border: '1px solid var(--border-glass)', backdropFilter: 'blur(4px)',
              pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: '8px'
            }}>
              <Navigation size={14} color="var(--brand-primary)" />
              <span style={{ color: '#fff', fontSize: '1rem', fontWeight: 700, fontFamily: 'monospace' }}>
                {hoverCoords.x} : {hoverCoords.y}
              </span>
            </div>
          )}
        </div>
      </div>

      <AddSpotModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        initialCoords={initialCoords}
        initialMap={filterMap === '全部地图' ? '老奥斯陆格湖' : filterMap}
        currentUser={currentUser}
        onAdd={(newSpot) => {
          setSpots(prev => [newSpot, ...prev]);
        }}
      />

      {/* 点位详细信息弹窗 */}
      <SpotDetailModal
        isOpen={!!selectedSpotModal}
        onClose={() => setSelectedSpotModal(null)}
        spot={selectedSpotModal}
        handleVote={handleVote}
        handleAddComment={handleAddComment}
        currentUser={currentUser}
        formatTimeAgo={formatTimeAgo}
        isStale={isStale}
      />
    </div>
  );
}

// SpotDetailModal Component
const SpotDetailModal = ({ isOpen, onClose, spot, handleVote, handleAddComment, currentUser, formatTimeAgo, isStale }) => {
  const [isZoomed, setIsZoomed] = useState(false);

  if (!isOpen || !spot) return null;

  const stale = isStale(spot.timestamp);

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000
    }}>
      {/* 放大镜视图 */}
      {isZoomed && spot.image && (
        <div
          onClick={() => setIsZoomed(false)}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0,0,0,0.9)', zIndex: 3000,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'zoom-out'
          }}
        >
          <img src={spot.image} alt="Enlarged" style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: '8px' }} />
        </div>
      )}

      <div style={{
        background: 'var(--bg-card)', borderRadius: '20px',
        width: '90%', maxWidth: '800px', maxHeight: '90vh',
        overflowY: 'auto', position: 'relative',
        boxShadow: '0 10px 30px rgba(0,0,0,0.3)',
        display: 'flex', flexDirection: 'column'
      }}>
        <button
          onClick={onClose}
          style={{
            position: 'absolute', top: '20px', right: '20px',
            background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '50%',
            width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', zIndex: 10, color: '#fff', fontSize: '1.2rem',
            backdropFilter: 'blur(4px)', transition: 'all 0.2s'
          }}
          onMouseOver={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.2)'}
          onMouseOut={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
        >
          <X size={20} />
        </button>

        <div style={{ padding: '30px', display: 'flex', flexDirection: 'column', gap: '24px', marginTop: '20px' }}>
          <h2 style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 10px 0', paddingRight: '50px' }}>
            {spot.desc || `${spot.map || '神秘水域'} 高产区域探秘记录`}
          </h2>

          {/* Meta Info */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px dashed var(--border-glass)', paddingBottom: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ width: '40px', height: '40px', borderRadius: '20px', background: 'rgba(255, 140, 0, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <User size={20} color="#ff8c00" />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ color: 'var(--text-primary)', fontSize: '1rem', fontWeight: 600 }}>{spot.author || '匿名探险家'}</span>
                  {spot.likes > 8 && <span style={{ background: '#ff3366', color: '#fff', fontSize: '0.7rem', padding: '3px 8px', borderRadius: '6px', fontWeight: 600 }}>大师</span>}
                </div>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{formatTimeAgo(spot.timestamp)} 发布</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '20px', color: 'var(--text-secondary)', fontSize: '0.95rem', fontWeight: 500 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><span>👁</span> {spot.views ?? 0}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', transition: '0.2s', color: spot.likes > 0 ? '#ff8c00' : 'inherit' }} onClick={(e) => { e.stopPropagation(); handleVote(spot.id, 'likes'); }}>
                <ThumbsUp size={18} /> {spot.likes}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', transition: '0.2s', color: spot.dislikes > 0 ? '#ff3366' : 'inherit' }} onClick={(e) => { e.stopPropagation(); handleVote(spot.id, 'dislikes'); }}>
                <ThumbsDown size={18} /> {spot.dislikes}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <MessageSquare size={18} /> {spot.comments?.length || 0}
              </div>
            </div>
          </div>

          {/* Main Details */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '16px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>水域</span>
              <span style={{ background: 'rgba(255, 140, 0, 0.1)', color: '#ff8c00', border: '1px solid rgba(255, 140, 0, 0.2)', padding: '6px 12px', borderRadius: '8px', fontSize: '0.95rem', fontWeight: 600 }}>{spot.map || '未知'}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>坐标</span>
              <span style={{ background: 'rgba(255, 140, 0, 0.1)', color: '#ff8c00', border: '1px solid rgba(255, 140, 0, 0.2)', padding: '6px 12px', borderRadius: '8px', fontSize: '0.95rem', fontWeight: 600 }}>{spot.name || '未知'}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>鱼种</span>
              <span style={{ background: 'rgba(255, 140, 0, 0.1)', color: '#ff8c00', border: '1px solid rgba(255, 140, 0, 0.2)', padding: '6px 12px', borderRadius: '8px', fontSize: '0.95rem', fontWeight: 600 }}>{spot.fish || '杂鱼'}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>饵料</span>
              <span style={{ background: 'rgba(255, 140, 0, 0.1)', color: '#ff8c00', border: '1px solid rgba(255, 140, 0, 0.2)', padding: '6px 12px', borderRadius: '8px', fontSize: '0.95rem', fontWeight: 600 }}>{spot.bait || '未知'}</span>
            </div>
          </div>

          {/* Tags */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>玩法标签</span>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {(spot.tags && spot.tags.length > 0 ? spot.tags : ['探索']).map(tag => (
                <span key={tag} style={{ background: 'rgba(0, 229, 255, 0.1)', color: 'var(--brand-primary)', border: '1px solid rgba(0, 229, 255, 0.2)', padding: '6px 12px', borderRadius: '20px', fontSize: '0.9rem', fontWeight: 600 }}>{tag}</span>
              ))}
            </div>
          </div>

          {/* Professional Parameters */}
          <div style={{ background: 'rgba(255,255,255,0.03)', padding: '20px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.08)' }}>
            <h3 style={{ color: 'var(--text-primary)', fontSize: '1.1rem', marginBottom: '15px', fontWeight: 600 }}>专业参数</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              {spot.bite_time && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', width: '40px' }}>鱼口</span>
                  <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '4px 10px', borderRadius: '6px', fontSize: '0.9rem', fontWeight: 600 }}>{spot.bite_time}</span>
                </div>
              )}
              {spot.gear && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', width: '40px' }}>渔具</span>
                  <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '4px 10px', borderRadius: '6px', fontSize: '0.9rem', fontWeight: 600 }}>{spot.gear}</span>
                </div>
              )}
              {spot.rig && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', width: '40px' }}>钓组</span>
                  <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '4px 10px', borderRadius: '6px', fontSize: '0.9rem', fontWeight: 600 }}>{spot.rig}</span>
                </div>
              )}
              {spot.power && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', width: '40px' }}>力度</span>
                  <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '4px 10px', borderRadius: '6px', fontSize: '0.9rem', fontWeight: 600 }}>{spot.power}</span>
                </div>
              )}
              {spot.depth && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', width: '40px' }}>深度</span>
                  <span style={{ background: 'rgba(255, 140, 0, 0.15)', color: '#ff8c00', padding: '4px 10px', borderRadius: '6px', fontSize: '0.9rem', fontWeight: 600 }}>{spot.depth}</span>
                </div>
              )}
              {stale && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', gridColumn: 'span 2' }}>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem', fontWeight: 'normal', border: '1px solid', padding: '4px 8px', borderRadius: '6px' }}>可能已刷新</span>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>此点位信息可能已过时，请谨慎参考。</span>
                </div>
              )}
            </div>
          </div>

          {/* 渔获截图展示区 (位于下方区域) */}
          {spot.image && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '10px' }}>
              <h3 style={{ color: 'var(--text-primary)', fontSize: '1.1rem', margin: 0, fontWeight: 600 }}>渔获截图</h3>
              <div
                onClick={() => setIsZoomed(true)}
                style={{
                  width: '100%', maxHeight: '400px', borderRadius: '12px', overflow: 'hidden',
                  border: '1px solid rgba(255,255,255,0.1)', cursor: 'zoom-in', position: 'relative'
                }}
              >
                <img src={spot.image} alt="spot preview" style={{ width: '100%', objectFit: 'contain', background: 'rgba(0,0,0,0.3)' }} />
                <div style={{ position: 'absolute', top: '10px', right: '10px', background: 'rgba(0,0,0,0.6)', padding: '6px 12px', borderRadius: '20px', fontSize: '0.8rem', color: '#fff' }}>
                  点击放大
                </div>
              </div>
            </div>
          )}

          {/* Comments Section */}
          <div style={{ background: 'rgba(0,0,0,0.02)', padding: '20px', borderRadius: '12px', border: '1px solid var(--border-glass)' }}>
            <h3 style={{ color: 'var(--text-primary)', fontSize: '1.1rem', marginBottom: '15px', fontWeight: 600 }}>渔获状态与评论 ({spot.comments?.length || 0})</h3>
            {spot.comments && spot.comments.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '16px' }}>
                {spot.comments.map((comment, i) => (
                  <div key={i} style={{ fontSize: '0.95rem', color: 'var(--text-primary)', paddingLeft: '15px', borderLeft: '3px solid var(--brand-secondary)', lineHeight: '1.5' }}>
                    {comment}
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: '0.95rem', color: 'var(--text-muted)', marginBottom: '16px', textAlign: 'center' }}>还没有人分享渔获状态，来抢沙发吧</div>
            )}
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                placeholder="交流一下这个点位的上鱼近况..."
                className="input-glass"
                style={{ fontSize: '0.95rem', padding: '12px 18px', flex: 1, background: '#fff', border: '1px solid var(--border-glass)', borderRadius: '10px', color: 'var(--text-primary)' }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target.value.trim() !== '') {
                    handleAddComment(spot.id, e.target.value);
                    e.target.value = '';
                  }
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// GuideDetailModal Component
function GuideDetailModal({ isOpen, onClose, guide, handleAddComment, currentUser }) {
  if (!isOpen || !guide) return null;

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000 }}>
      <div style={{ background: 'var(--bg-dark)', width: '100%', maxWidth: '900px', height: '100vh', display: 'flex', flexDirection: 'column', position: 'relative', overflowY: 'auto', boxShadow: '0 0 40px rgba(0,0,0,0.5)' }}>

        {/* Floating Close Button */}
        <button onClick={onClose} style={{ position: 'absolute', top: '20px', right: '20px', background: 'rgba(0,0,0,0.5)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '50%', width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: 10, color: '#fff', backdropFilter: 'blur(4px)', transition: 'all 0.2s' }}>
          <X size={20} />
        </button>

        {/* Header Cover Image */}
        {guide.image && (
          <div style={{ width: '100%', height: '350px', position: 'relative', flexShrink: 0 }}>
            <img src={guide.image} alt={guide.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, background: 'linear-gradient(to top, var(--bg-dark), transparent)' }}></div>
          </div>
        )}

        {/* Article Content */}
        <div style={{ padding: '40px 60px', flex: 1, display: 'flex', flexDirection: 'column', marginTop: guide.image ? '-80px' : '0', zIndex: 2 }}>
          <div style={{ marginBottom: '30px' }}>
            <span style={{ background: 'rgba(0, 229, 255, 0.15)', color: 'var(--brand-primary)', padding: '4px 12px', borderRadius: '6px', fontSize: '0.9rem', fontWeight: 600 }}>{guide.category}</span>
            <h1 style={{ fontSize: '2.4rem', color: 'var(--text-primary)', margin: '16px 0', lineHeight: 1.3 }}>{guide.title}</h1>

            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', color: 'var(--text-muted)', fontSize: '0.95rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{ width: '30px', height: '30px', borderRadius: '15px', background: 'rgba(255, 140, 0, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <User size={16} color="#ff8c00" />
                </div>
                <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{guide.author}</span>
              </div>
              <span>最后更新于 {new Date(guide.timestamp).toLocaleDateString()}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>👁 {guide.views} 次阅读</span>
            </div>
          </div>

          <div style={{ color: 'var(--text-primary)', fontSize: '1.15rem', lineHeight: '1.8', whiteSpace: 'pre-wrap', marginBottom: '40px' }}>
            {guide.content}
          </div>

          <div style={{ display: 'flex', gap: '16px', marginBottom: '40px' }}>
            <button
              onClick={() => handleLikeGuide && handleLikeGuide(guide.id)}
              className="btn btn-secondary"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 24px' }}
            >
              <ThumbsUp size={18} /> 赞同该攻略 ({guide.likes})
            </button>
          </div>

          {/* Comments */}
          <div style={{ background: 'var(--bg-card)', padding: '30px', borderRadius: '16px', border: '1px solid var(--border-glass)' }}>
            <h3 style={{ margin: '0 0 20px 0', fontSize: '1.3rem', display: 'flex', alignItems: 'center', gap: '10px' }}><MessageSquare size={20} /> 经验探讨 ({guide.comments?.length || 0})</h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginBottom: '24px' }}>
              {guide.comments && guide.comments.length > 0 ? (
                guide.comments.map((comment, i) => (
                  <div key={i} style={{ padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: '12px', fontSize: '1rem', lineHeight: '1.6' }}>
                    {comment}
                  </div>
                ))
              ) : (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '20px' }}>目前还没有渔夫探讨过这篇攻略。</div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <input
                type="text"
                placeholder="分享您的观点..."
                className="input-glass"
                style={{ flex: 1, padding: '14px 20px', fontSize: '1rem' }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target.value.trim() !== '') {
                    handleAddComment(guide.id, e.target.value);
                    e.target.value = '';
                  }
                }}
              />
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}

// AddGuideModal Component
function AddGuideModal({ isOpen, onClose, onAdd, currentUser }) {
  if (!isOpen) return null;

  const [formData, setFormData] = useState({
    title: '', category: '新手教程', content: '', image: null
  });

  const categories = ['新手教程', '路线分享', '配饵打窝', '技巧心得', '其它'];

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => setFormData({ ...formData, image: reader.result });
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.title || !formData.content) return;

    const newGuide = {
      title: formData.title,
      category: formData.category,
      content: formData.content,
      image: formData.image,
      author: currentUser || '社区隐士',
      timestamp: Date.now(),
      views: 0,
      likes: 0,
      comments: []
    };

    // 写入 Supabase
    const { data, error } = await supabase.from('guides').insert([newGuide]).select();

    if (!error && data) {
      onAdd(data[0]);
    } else {
      console.error('发布攻略失败', error);
      // Fallback 悲观更新，防止完全没反应
      onAdd({ ...newGuide, id: Date.now() });
    }

    setFormData({ title: '', category: '新手教程', content: '', image: null });
    onClose();
  };

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000 }}>
      <div className="glass-panel" style={{ width: '90%', maxWidth: '800px', maxHeight: '90vh', background: 'var(--bg-card)', borderRadius: '20px', padding: '30px', position: 'relative', overflowY: 'auto' }}>
        <button onClick={onClose} style={{ position: 'absolute', top: '20px', right: '20px', background: 'rgba(255,255,255,0.1)', border: 'none', borderRadius: '50%', width: '36px', height: '36px', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <X size={18} />
        </button>
        <h2 style={{ margin: '0 0 24px 0', fontSize: '1.5rem', display: 'flex', alignItems: 'center', gap: '8px' }}><BookOpen color="var(--brand-primary)" /> 撰写新攻略</h2>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{ display: 'flex', gap: '20px' }}>
            <div style={{ flex: 2 }}>
              <label style={{ display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>文章标题</label>
              <input required value={formData.title} onChange={e => setFormData({ ...formData, title: e.target.value })} className="input-glass" placeholder="例如：沃尔霍夫河搬砖点及抛竿技巧" style={{ width: '100%' }} />
            </div>
            <div style={{ flex: 1 }}>
              <label style={{ display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>分类专区</label>
              <select value={formData.category} onChange={e => setFormData({ ...formData, category: e.target.value })} className="input-glass" style={{ width: '100%', cursor: 'pointer', background: 'rgba(0,0,0,0.2)' }}>
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>攻略封面图 (选填，建议 16:9)</label>
            <input type="file" accept="image/*" onChange={handleImageUpload} style={{ display: 'none' }} id="guide-img-upload" />
            <label htmlFor="guide-img-upload" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '140px', border: '2px dashed var(--border-glass)', borderRadius: '12px', cursor: 'pointer', overflow: 'hidden', position: 'relative' }}>
              {formData.image ? (
                <>
                  <img src={formData.image} alt="preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <div style={{ position: 'absolute', background: 'rgba(0,0,0,0.5)', padding: '4px 12px', borderRadius: '20px', color: '#fff', fontSize: '0.9rem' }}>更换图片</div>
                </>
              ) : (
                <div style={{ color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                  <ImageIcon size={32} />
                  <span>点击上传封面图片</span>
                </div>
              )}
            </label>
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>正文内容</label>
            <textarea required value={formData.content} onChange={e => setFormData({ ...formData, content: e.target.value })} className="input-glass" placeholder="在此输入你的长篇攻略，支持手动换行分离段落..." style={{ width: '100%', minHeight: '250px', resize: 'vertical', lineHeight: '1.6' }} />
          </div>

          <button type="submit" className="btn btn-primary" style={{ padding: '14px', fontSize: '1.1rem', marginTop: '10px' }}>发布至社区指南</button>
        </form>
      </div>
    </div>
  );
}

// 个人中心组件
function ProfileView({ currentUser, onLogout }) {
  const [avatar, setAvatar] = useState(null);
  const [bio, setBio] = useState('');
  const [bioSaving, setBioSaving] = useState(false);
  const [bioMsg, setBioMsg] = useState('');

  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState('');

  // 初始化：从 Supabase 读取头像和简介
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('users').select('avatar_url, bio').eq('username', currentUser).single();
      if (data) {
        if (data.avatar_url) setAvatar(data.avatar_url);
        if (data.bio) setBio(data.bio);
      }
    })();
  }, [currentUser]);

  // 上传头像
  const handleAvatarChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = async () => {
      const base64 = reader.result;
      setAvatar(base64);
      await supabase.from('users').update({ avatar_url: base64 }).eq('username', currentUser);
    };
    reader.readAsDataURL(file);
  };

  // 保存简介
  const handleSaveBio = async () => {
    setBioSaving(true); setBioMsg('');
    const { error } = await supabase.from('users').update({ bio }).eq('username', currentUser);
    setBioMsg(error ? '❌ 保存失败' : '✅ 保存成功');
    setBioSaving(false);
    setTimeout(() => setBioMsg(''), 3000);
  };

  // 修改密码
  const handleChangePwd = async () => {
    setPwdMsg(''); setPwdSaving(true);
    if (newPwd !== confirmPwd) { setPwdMsg('❌ 两次密码不一致'); setPwdSaving(false); return; }
    if (newPwd.length < 4) { setPwdMsg('❌ 新密码至少4位'); setPwdSaving(false); return; }

    const { data: user } = await supabase.from('users')
      .select('id').eq('username', currentUser).eq('password', oldPwd).single();
    if (!user) { setPwdMsg('❌ 旧密码错误'); setPwdSaving(false); return; }

    const { error } = await supabase.from('users').update({ password: newPwd }).eq('username', currentUser);
    if (error) { setPwdMsg('❌ 修改失败'); } else {
      setPwdMsg('✅ 密码已更新');
      setOldPwd(''); setNewPwd(''); setConfirmPwd('');
    }
    setPwdSaving(false);
    setTimeout(() => setPwdMsg(''), 3000);
  };

  const inputStyle = {
    width: '100%', padding: '12px 14px', borderRadius: '10px', boxSizing: 'border-box',
    background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)',
    color: 'var(--text-primary)', fontSize: '0.95rem', outline: 'none'
  };
  const sectionStyle = {
    background: 'rgba(255,255,255,0.04)', borderRadius: '14px',
    padding: '24px', border: '1px solid rgba(255,255,255,0.08)'
  };

  return (
    <div style={{ padding: '32px', maxWidth: '620px', display: 'flex', flexDirection: 'column', gap: '24px', overflowY: 'auto', height: '100%', boxSizing: 'border-box' }}>
      <h2 style={{ fontSize: '1.6rem', fontWeight: 700, margin: 0 }}>个人中心</h2>

      {/* 头像区 */}
      <div style={sectionStyle}>
        <div style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '16px', color: 'var(--brand-primary)' }}>🖼️ 个人头像</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
          <label style={{ cursor: 'pointer', position: 'relative' }}>
            <div style={{
              width: '90px', height: '90px', borderRadius: '50%', overflow: 'hidden',
              border: '2px solid var(--brand-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(0,229,255,0.08)', position: 'relative'
            }}>
              {avatar
                ? <img src={avatar} alt="avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <User size={40} color="var(--brand-primary)" />}
              <div style={{
                position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                opacity: 0, transition: '0.2s', borderRadius: '50%'
              }} className="avatar-hover-overlay">
                <span style={{ color: '#fff', fontSize: '1.4rem' }}>📷</span>
              </div>
            </div>
            <input type="file" accept="image/*" onChange={handleAvatarChange} style={{ display: 'none' }} />
          </label>
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.8 }}>
            <div style={{ fontWeight: 600, fontSize: '1.1rem', color: 'var(--text-primary)' }}>{currentUser}</div>
            <div>社区认证渔夫</div>
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>点击头像可更换图片</div>
          </div>
        </div>
      </div>

      {/* 编辑简介 */}
      <div style={sectionStyle}>
        <div style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '16px', color: 'var(--brand-primary)' }}>✏️ 个人简介</div>
        <textarea
          style={{ ...inputStyle, resize: 'vertical', minHeight: '90px' }}
          placeholder="介绍一下自己，比如常去的水域和最爱的鱼种..."
          value={bio} onChange={e => setBio(e.target.value)}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '12px' }}>
          <button
            onClick={handleSaveBio} disabled={bioSaving}
            style={{ padding: '10px 24px', borderRadius: '10px', background: 'var(--brand-primary)', color: '#000', fontWeight: 700, border: 'none', cursor: 'pointer', fontSize: '0.95rem' }}
          >
            {bioSaving ? '保存中...' : '保存资料'}
          </button>
          {bioMsg && <span style={{ fontSize: '0.9rem', color: bioMsg.startsWith('✅') ? '#00e5a0' : '#ff3366' }}>{bioMsg}</span>}
        </div>
      </div>

      {/* 修改密码 */}
      <div style={sectionStyle}>
        <div style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '16px', color: 'var(--brand-primary)' }}>🔒 修改密码</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <input style={inputStyle} type="password" placeholder="当前密码" value={oldPwd} onChange={e => setOldPwd(e.target.value)} />
          <input style={inputStyle} type="password" placeholder="新密码（至少4位）" value={newPwd} onChange={e => setNewPwd(e.target.value)} />
          <input style={inputStyle} type="password" placeholder="再次输入新密码" value={confirmPwd} onChange={e => setConfirmPwd(e.target.value)} />
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <button
              onClick={handleChangePwd} disabled={pwdSaving}
              style={{ padding: '10px 24px', borderRadius: '10px', background: 'rgba(0,229,255,0.15)', color: 'var(--brand-primary)', fontWeight: 700, border: '1px solid var(--brand-primary)', cursor: 'pointer', fontSize: '0.95rem' }}
            >
              {pwdSaving ? '验证中...' : '确认修改'}
            </button>
            {pwdMsg && <span style={{ fontSize: '0.9rem', color: pwdMsg.startsWith('✅') ? '#00e5a0' : '#ff3366' }}>{pwdMsg}</span>}
          </div>
        </div>
      </div>

      {/* 退出登录 */}
      <div>
        <button
          onClick={onLogout}
          style={{ padding: '10px 24px', borderRadius: '10px', background: 'rgba(255,51,102,0.1)', color: '#ff3366', border: '1px solid rgba(255,51,102,0.3)', fontWeight: 700, cursor: 'pointer', fontSize: '0.95rem' }}
        >
          <LogOut size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          退出登录
        </button>
      </div>

      <style>{`
        label:hover .avatar-hover-overlay { opacity: 1 !important; }
      `}</style>
    </div>
  );
}

// 攻略视图组件
function GuideView({ guides, setGuides, currentUser, handleAddComment, handleLikeGuide }) {
  const [activeCategory, setActiveCategory] = useState('全部');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedGuideModal, setSelectedGuideModal] = useState(null);
  const categories = ['全部', '新手教程', '路线分享', '配饵打窝', '技巧心得', '其它'];

  const filteredGuides = activeCategory === '全部'
    ? guides
    : guides.filter(g => g.category === activeCategory);

  const handleAddGuide = (newGuide) => {
    setGuides(prev => [newGuide, ...prev]);
  };

  return (
    <div style={{
      flex: 1, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden',
      backgroundImage: 'url("/垂钓.png")', backgroundSize: 'cover', backgroundPosition: 'center', backgroundAttachment: 'fixed',
      position: 'relative'
    }}>
      {/* 顶部操作栏 */}
      <div style={{ padding: '20px 30px', borderBottom: '1px solid var(--border-glass)', background: 'var(--bg-card)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
          <h2 style={{ fontSize: '1.4rem', margin: 0, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <BookOpen size={24} color="var(--brand-primary)" />
            钓手进阶文库
          </h2>
          <div style={{ display: 'flex', gap: '8px', background: 'rgba(0,0,0,0.2)', padding: '4px', borderRadius: '12px' }}>
            {categories.map(cat => (
              <div
                key={cat}
                onClick={() => setActiveCategory(cat)}
                style={{
                  padding: '6px 16px', borderRadius: '8px', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 600, transition: 'all 0.2s',
                  background: activeCategory === cat ? 'var(--brand-primary)' : 'transparent',
                  color: activeCategory === cat ? '#000' : 'var(--text-secondary)'
                }}
              >
                {cat}
              </div>
            ))}
          </div>
        </div>

        <button onClick={() => setIsModalOpen(true)} className="btn btn-primary" style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 20px', borderRadius: '12px' }}>
          <span style={{ fontSize: '1.2rem' }}>✍️</span> 发布新攻略
        </button>
      </div>

      {/* 攻略列表展现区 */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '30px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div style={{ width: '100%', maxWidth: '900px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {filteredGuides.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '40px' }}>
              该分类下暂无文章，第一篇就由你来谱写吧。
            </div>
          ) : (
            filteredGuides.map(guide => (
              <div
                key={guide.id}
                onClick={() => setSelectedGuideModal(guide)}
                className="glass-panel"
                style={{ display: 'flex', gap: '20px', padding: '24px', borderRadius: '16px', cursor: 'pointer', transition: 'all 0.2s', border: '1px solid var(--border-glass)' }}
                onMouseOver={(e) => e.currentTarget.style.borderColor = 'var(--brand-primary)'}
                onMouseOut={(e) => e.currentTarget.style.borderColor = 'var(--border-glass)'}
              >

                {guide.image && (
                  <div style={{ width: '200px', height: '140px', borderRadius: '12px', overflow: 'hidden', flexShrink: 0 }}>
                    <img src={guide.image} alt={guide.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </div>
                )}

                <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '10px' }}>
                    <span style={{ background: 'rgba(0, 229, 255, 0.15)', color: 'var(--brand-primary)', padding: '2px 8px', borderRadius: '6px', fontSize: '0.8rem', fontWeight: 600 }}>{guide.category}</span>
                    <h3 style={{ margin: 0, fontSize: '1.3rem', color: 'var(--text-primary)', fontWeight: 700, lineHeight: 1.3 }}>{guide.title}</h3>
                  </div>

                  <p style={{ margin: '0 0 16px 0', color: 'var(--text-secondary)', fontSize: '0.95rem', lineHeight: '1.6', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {guide.content}
                  </p>

                  <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <User size={14} color="#ff8c00" />
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{guide.author}</span>
                      <span>·</span>
                      <span>{new Date(guide.timestamp).toLocaleDateString()}</span>
                    </div>
                    <div style={{ display: 'flex', gap: '16px' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>👁 {guide.views}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><ThumbsUp size={14} /> {guide.likes}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><MessageSquare size={14} /> {guide.comments?.length || 0}</span>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <AddGuideModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onAdd={handleAddGuide}
        currentUser={currentUser}
      />

      <GuideDetailModal
        isOpen={!!selectedGuideModal}
        onClose={() => setSelectedGuideModal(null)}
        guide={selectedGuideModal}
        handleAddComment={handleAddComment}
        handleLikeGuide={handleLikeGuide}
        currentUser={currentUser}
      />
    </div>
  );
}

function MainApp({ currentUser, onLogout }) {
  const [spots, setSpots] = useState([]);
  const [guides, setGuides] = useState([]);
  const [loadingData, setLoadingData] = useState(true);

  // --- 初始化 Supabase 数据 ---
  useEffect(() => {
    const fetchData = async () => {
      setLoadingData(true);
      // Fetch spots (因为我们用 supabase 存储)
      const { data: spotsData, error: spotsError } = await supabase
        .from('spots')
        .select(`
          *,
          comments (*)
        `)
        .order('timestamp', { ascending: false });

      if (!spotsError && spotsData) {
        // 重组数据结构以适应前端 (将 comments 数组简化为字符串数组，前端简单显示)
        const formattedSpots = spotsData.map(spot => ({
          ...spot,
          comments: spot.comments ? spot.comments.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(c => c.content) : []
        }));
        setSpots(formattedSpots);
      } else {
        console.error("Fetch spots failed", spotsError);
      }

      // 获取 Guides 从 Supabase
      const { data: guidesData, error: guidesError } = await supabase
        .from('guides')
        .select('*')
        .order('timestamp', { ascending: false });

      if (!guidesError && guidesData) {
        setGuides(guidesData);
      } else {
        console.error("Fetch guides failed", guidesError);
        setGuides(initialGuides); // 失败时 Fallback
      }

      setLoadingData(false);
    };

    fetchData();
  }, []);

  const [activeTab, setActiveTab] = useState('home');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [expandedComments, setExpandedComments] = useState({});
  const [sortBy, setSortBy] = useState('new');

  // Persistence (不再同步 spots / guides 到 localStroge)

  // 处理地图标点点赞/踩
  const handleVote = async (id, type) => {
    // 乐观更新 UI
    const targetSpot = spots.find(s => s.id === id);
    if (!targetSpot) return;

    const newVal = targetSpot[type] + 1;
    setSpots(spots.map(spot => spot.id === id ? { ...spot, [type]: newVal } : spot));

    // 调用后端更新
    await supabase.from('spots').update({ [type]: newVal }).eq('id', id);
  };

  // 处理攻略点赞
  const handleLikeGuide = async (id) => {
    const targetGuide = guides.find(g => g.id === id);
    if (!targetGuide) return;

    const newVal = (targetGuide.likes || 0) + 1;

    // 乐观更新 UI
    setGuides(guides.map(guide => guide.id === id ? { ...guide, likes: newVal } : guide));

    // 如果弹窗里的是当前被点赞的，也要更新
    // (因为 GuideView 内部状态，重新渲染会自动更新 props 里的 guide，前提是 App state 修改触发渲染)

    await supabase.from('guides').update({ likes: newVal }).eq('id', id);
  };
  // 处理添加评论
  const handleAddComment = async (id, commentText) => {
    if (!commentText.trim()) return;
    const formattedComment = `[${currentUser}] ${commentText}`;

    // 乐观更新 UI
    setSpots(spots.map(spot => spot.id === id ? { ...spot, comments: [formattedComment, ...spot.comments] } : spot));

    // 后端写入
    await supabase.from('comments').insert({
      spot_id: id,
      author: currentUser,
      content: formattedComment
    });
  };

  const isStale = (timestamp) => {
    return (Date.now() - timestamp) > 24 * 3600000;
  };

  // 调整地图的比例: 宽1200, 高1300
  // [y, x] -> [[0, 0], [1300, 1200]]
  const bounds = [[0, 0], [1300, 1200]];

  // 使用新提供的地图文件
  const mapImageUrl = "/00.png";

  return (
    <div style={{
      display: 'flex', width: '100vw', height: '100vh', color: 'var(--text-primary)', overflow: 'hidden', position: 'relative',
      backgroundImage: 'url("/上鱼.png")', backgroundSize: 'cover', backgroundPosition: 'center', backgroundAttachment: 'fixed'
    }}>
      {/* 全局遮罩，让内容区可读 */}


      {/* Sidebar 侧边栏 */}
      <nav style={{
        width: '240px', background: 'var(--bg-card)', borderRight: '1px solid rgba(0,0,0,0.05)',
        display: 'flex', flexDirection: 'column', zIndex: 2000
      }}>
        {/* LOGO */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '24px 20px', borderBottom: '1px solid rgba(0,0,0,0.05)', marginBottom: '16px' }}>
          <h1 className="text-gradient" style={{ fontSize: '1.2rem', fontWeight: 800, margin: 0, letterSpacing: '0.5px' }}>
            俄钓社区
          </h1>
        </div>

        {/* 菜单项 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '0 12px' }}>
          {[
            { id: 'home', icon: Home, label: '首页' },
            { id: 'map', icon: MapPin, label: '点位' },
            { id: 'guide', icon: BookOpen, label: '攻略' },
            { id: 'profile', icon: User, label: '个人中心' }
          ].map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <div
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderRadius: '8px',
                  cursor: 'pointer', transition: 'all 0.2s',
                  background: isActive ? 'rgba(0, 229, 255, 0.1)' : 'transparent',
                  color: isActive ? 'var(--brand-primary)' : 'var(--text-secondary)'
                }}
                onMouseOver={(e) => { if (!isActive) e.currentTarget.style.background = 'rgba(0,0,0,0.05)' }}
                onMouseOut={(e) => { if (!isActive) e.currentTarget.style.background = 'transparent' }}
              >
                <Icon size={18} />
                <span style={{ fontSize: '1rem', fontWeight: isActive ? 600 : 400 }}>{item.label}</span>
              </div>
            );
          })}
        </div>
      </nav>

      {/* 右侧动态内容区 Content Area */}
      <main style={{ flex: 1, position: 'relative', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>

        {/* 根据 activeTab 渲染不同页面 */}
        {activeTab === 'home' && (
          <div style={{ flex: 1 }} />
        )}

        {activeTab === 'map' && (
          <MapSpotView
            spots={spots} setSpots={setSpots} currentUser={currentUser}
            isModalOpen={isModalOpen} setIsModalOpen={setIsModalOpen}
            expandedComments={expandedComments} setExpandedComments={setExpandedComments}
            sortBy={sortBy} setSortBy={setSortBy}
            handleAddComment={handleAddComment} handleVote={handleVote}
            isStale={isStale} bounds={bounds} mapImageUrl={mapImageUrl}
          />
        )}

        {activeTab === 'guide' && (
          <GuideView
            guides={guides}
            setGuides={setGuides}
            currentUser={currentUser}
            handleAddComment={async (id, commentText) => {
              if (!commentText.trim()) return;
              const formattedComment = `[${currentUser}] ${commentText}`;

              // 找到目标攻略现有的评论
              const targetGuide = guides.find(g => g.id === id);
              if (!targetGuide) return;

              const newComments = [formattedComment, ...(targetGuide.comments || [])];

              // 乐观更新 UI
              setGuides(guides.map(guide =>
                guide.id === id ? { ...guide, comments: newComments } : guide
              ));

              // 后端更新
              await supabase.from('guides').update({ comments: newComments }).eq('id', id);
            }}
            handleLikeGuide={handleLikeGuide}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileView currentUser={currentUser} onLogout={onLogout} />
        )}

      </main>
    </div>
  );
}

// ==========================================
// 更新通知横幅组件 (Update Notification Banner)
// ==========================================
const UpdateBanner = ({ updateInfo, onDismiss, onInstall, installing }) => {
  if (!updateInfo) return null;

  return (
    <div style={{
      position: 'fixed',
      bottom: '24px',
      right: '24px',
      zIndex: 9999,
      width: '380px',
      background: 'linear-gradient(135deg, rgba(10, 20, 30, 0.96) 0%, rgba(0, 30, 50, 0.96) 100%)',
      backdropFilter: 'blur(20px)',
      WebkitBackdropFilter: 'blur(20px)',
      border: '1px solid rgba(0, 229, 255, 0.3)',
      borderRadius: '16px',
      boxShadow: '0 24px 64px rgba(0, 100, 200, 0.25), 0 0 0 1px rgba(0,229,255,0.05)',
      overflow: 'hidden',
      animation: 'slideInUp 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
    }}>
      <style>{`
        @keyframes slideInUp {
          from { opacity: 0; transform: translateY(24px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>

      {/* 顶部进度条（更新时闪烁） */}
      {installing && (
        <div style={{
          height: '3px',
          background: 'linear-gradient(90deg, #00e5ff, #0099ff, #00e5ff)',
          backgroundSize: '200% 100%',
          animation: 'shimmer 1.5s infinite linear',
        }} />
      )}

      <div style={{ padding: '20px' }}>
        {/* 标题行 */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '36px', height: '36px', borderRadius: '10px',
              background: 'linear-gradient(135deg, #00e5ff22, #0099ff33)',
              border: '1px solid rgba(0,229,255,0.3)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '20px'
            }}>
              🎣
            </div>
            <div>
              <div style={{ color: '#fff', fontWeight: 700, fontSize: '0.95rem', lineHeight: 1.2 }}>
                发现新版本可用！
              </div>
              <div style={{ color: 'rgba(0, 229, 255, 0.8)', fontSize: '0.8rem', marginTop: '2px' }}>
                v{updateInfo.currentVersion} → <span style={{ color: '#00e5ff', fontWeight: 700 }}>v{updateInfo.version}</span>
              </div>
            </div>
          </div>
          <button
            onClick={onDismiss}
            disabled={installing}
            style={{
              background: 'none', border: 'none', color: 'rgba(255,255,255,0.4)',
              cursor: 'pointer', padding: '4px', borderRadius: '6px',
              transition: '0.2s', lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>

        {/* 更新说明 */}
        {updateInfo.body && (
          <div style={{
            background: 'rgba(255,255,255,0.04)',
            borderLeft: '2px solid rgba(0,229,255,0.3)',
            padding: '8px 12px', borderRadius: '0 8px 8px 0',
            marginBottom: '16px',
            color: 'rgba(255,255,255,0.65)', fontSize: '0.82rem', lineHeight: 1.5,
            maxHeight: '60px', overflowY: 'auto',
          }}>
            {updateInfo.body}
          </div>
        )}

        {/* 操作按钮 */}
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={onInstall}
            disabled={installing}
            style={{
              flex: 1, padding: '10px', borderRadius: '10px', border: 'none',
              background: installing
                ? 'rgba(0, 229, 255, 0.2)'
                : 'linear-gradient(90deg, #00e5ff, #0099ff)',
              color: installing ? 'rgba(0,229,255,0.7)' : '#000',
              fontWeight: 700, fontSize: '0.9rem', cursor: installing ? 'not-allowed' : 'pointer',
              transition: 'all 0.2s',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
            }}
          >
            {installing ? (
              <>
                <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '2px solid rgba(0,229,255,0.5)', borderTopColor: '#00e5ff', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
                正在更新...
              </>
            ) : '⬇ 立即更新'}
          </button>
          <button
            onClick={onDismiss}
            disabled={installing}
            style={{
              padding: '10px 16px', borderRadius: '10px',
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(255,255,255,0.1)',
              color: 'rgba(255,255,255,0.5)',
              fontSize: '0.85rem', cursor: 'pointer', transition: '0.2s',
            }}
          >
            稍后
          </button>
        </div>
      </div>
    </div>
  );
};

// 顶层路由容器
export default function App() {
  // 不再有免密记忆，每次打开均要求重新登录
  const [currentUser, setCurrentUser] = useState(null);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (!isTauri) return;

    let unlisten;
    const setupListener = async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen('update-available', (event) => {
          setUpdateInfo(event.payload);
        });
      } catch (e) {
        console.warn('[Updater] 事件监听失败:', e);
      }
    };

    setupListener();
    return () => { if (unlisten) unlisten(); };
  }, []);

  const handleInstallUpdate = async () => {
    if (!isTauri || !updateInfo) return;
    setInstalling(true);
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const update = await check();
      if (update) {
        await update.downloadAndInstall();
        const { relaunch } = await import('@tauri-apps/plugin-process');
        await relaunch();
      }
    } catch (e) {
      console.error('[Updater] 更新安装失败:', e);
      setInstalling(false);
    }
  };

  if (!currentUser) {
    return (
      <>
        <AuthPage onLoginSuccess={(username) => setCurrentUser(username)} />
        <UpdateBanner
          updateInfo={updateInfo}
          onDismiss={() => setUpdateInfo(null)}
          onInstall={handleInstallUpdate}
          installing={installing}
        />
      </>
    );
  }

  return (
    <>
      <MainApp
        currentUser={currentUser}
        onLogout={() => setCurrentUser(null)}
      />
      <UpdateBanner
        updateInfo={updateInfo}
        onDismiss={() => setUpdateInfo(null)}
        onInstall={handleInstallUpdate}
        installing={installing}
      />
    </>
  );
}

